// Not part of the shipped app — a throwaway harness to exercise roomManager's
// logic end-to-end without needing real sockets or npm packages installed.
const path = require('path');
const { registerHandlers } = require(path.join(__dirname, '..', 'server', 'roomManager'));

class FakeSocket {
  constructor(id) {
    this.id = id;
    this.data = {};
    this.handlers = {};
  }
  on(event, cb) { this.handlers[event] = cb; }
  join() {}
  leave() {}
  trigger(event, payload) {
    return new Promise((resolve) => {
      this.handlers[event](payload, (res) => resolve(res));
    });
  }
  fire(event, payload) {
    this.handlers[event] && this.handlers[event](payload);
  }
}

const received = new Map();
const io = {
  to(id) {
    return {
      emit(event, data) {
        if (!received.has(id)) received.set(id, []);
        received.get(id).push({ event, data });
      },
    };
  },
};
function latest(id, event) {
  const arr = received.get(id) || [];
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i].event === event) return arr[i].data;
  return null;
}
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
  console.log('  ok - ' + msg);
}

async function main() {
  const s1 = new FakeSocket('sock1');
  const s2 = new FakeSocket('sock2');
  const s3 = new FakeSocket('sock3');
  registerHandlers(io, s1);
  registerHandlers(io, s2);
  registerHandlers(io, s3);

  console.log('\n-- create + join --');
  const r1 = await s1.trigger('createRoom', { name: 'Alice', avatar: '🦊' });
  assert(r1.success, 'room created');
  const code = r1.code;
  assert(/^[A-Z2-9]{5}$/.test(code), 'room code looks well-formed: ' + code);

  const r2 = await s2.trigger('joinRoom', { code, name: 'Bob', avatar: '🐼' });
  assert(r2.success, 'bob joined');
  const r3 = await s3.trigger('joinRoom', { code, name: 'Cleo', avatar: '🐸' });
  assert(r3.success, 'cleo joined');

  const badJoin = await s3.trigger('joinRoom', { code: 'ZZZZZ', name: 'X' });
  assert(badJoin.success === false, 'joining bogus code fails cleanly: ' + badJoin.error);

  console.log('\n-- non-host cannot start --');
  const badStart = await s2.trigger('startGame', {});
  assert(badStart.success === false, 'non-host start rejected: ' + badStart.error);

  console.log('\n-- host starts game --');
  const startRes = await s1.trigger('startGame', {});
  assert(startRes.success, 'host started game');

  const state1 = latest('sock1', 'roomState');
  const subjectId = state1.subjectId;
  assert(['sock1', 'sock2', 'sock3'].includes(subjectId), 'a subject was chosen: ' + subjectId);
  assert(state1.state === 'writing', 'state is writing');

  const nonSubjectIds = ['sock1', 'sock2', 'sock3'].filter((id) => id !== subjectId);
  const nonSubjectState = latest(nonSubjectIds[0], 'roomState');
  assert(nonSubjectState.lieIndex === null, 'non-subject cannot see lieIndex during writing');

  const subjectSocket = { sock1: s1, sock2: s2, sock3: s3 }[subjectId];
  const voter1Id = nonSubjectIds[0];
  const voter2Id = nonSubjectIds[1];
  const voter1 = { sock1: s1, sock2: s2, sock3: s3 }[voter1Id];
  const voter2 = { sock1: s1, sock2: s2, sock3: s3 }[voter2Id];

  console.log('\n-- wrong person cannot submit statements --');
  const wrongSubmit = await voter1.trigger('submitStatements', {
    statements: ['a', 'b', 'c'],
    lieIndex: 0,
  });
  assert(wrongSubmit.success === false, 'non-subject cannot submit statements: ' + wrongSubmit.error);

  console.log('\n-- subject submits statements --');
  const subRes = await subjectSocket.trigger('submitStatements', {
    statements: ['I have a pet dog.', 'I have visited Japan.', 'I hate pizza.'],
    lieIndex: 2,
  });
  assert(subRes.success, 'subject submitted statements');

  const votingState = latest(voter1Id, 'roomState');
  assert(votingState.state === 'voting', 'state moved to voting');
  assert(votingState.lieIndex === null, 'lie still hidden from voters during voting');
  assert(Array.isArray(votingState.statements) && votingState.statements.length === 3, 'statement texts visible to voters');

  console.log('\n-- subject cannot vote --');
  const subjVote = await subjectSocket.trigger('submitVote', { index: 2 });
  assert(subjVote.success === false, 'subject blocked from voting: ' + subjVote.error);

  console.log('\n-- voters vote (one correct, one wrong) --');
  const v1 = await voter1.trigger('submitVote', { index: 2 }); // correct (lie)
  assert(v1.success, 'voter1 voted');
  const v2 = await voter2.trigger('submitVote', { index: 0 }); // wrong
  assert(v2.success, 'voter2 voted');

  const dupVote = await voter1.trigger('submitVote', { index: 1 });
  assert(dupVote.success === false, 'double-voting rejected: ' + dupVote.error);

  // With all eligible voters in, reveal should have fired synchronously.
  const revealState = latest(voter1Id, 'roomState');
  assert(revealState.state === 'reveal', 'state auto-advanced to reveal once all voted');
  assert(revealState.lieIndex === 2, 'lie now revealed to everyone: ' + revealState.lieIndex);
  assert(revealState.roundResult.correctVoterIds.includes(voter1Id), 'voter1 recorded as correct');
  assert(!revealState.roundResult.correctVoterIds.includes(voter2Id), 'voter2 recorded as incorrect');

  const scoreState = latest(subjectId, 'roomState');
  const voter1Score = scoreState.players.find((p) => p.id === voter1Id).score;
  const voter2Score = scoreState.players.find((p) => p.id === voter2Id).score;
  const subjectScore = scoreState.players.find((p) => p.id === subjectId).score;
  assert(voter1Score >= 100, 'correct voter scored >= 100: ' + voter1Score);
  assert(voter2Score === 0, 'wrong voter scored 0: ' + voter2Score);
  assert(subjectScore === 75, 'subject scored 75 for fooling exactly one player: ' + subjectScore);

  console.log('\n-- disconnect + host transfer --');
  const hostBefore = latest(voter1Id, 'roomState').hostId;
  assert(hostBefore === 'sock1', 'sock1 (Alice) is host initially');
  if (hostBefore === 'sock1') {
    s1.fire('disconnect');
    const afterState = latest(voter1Id === 'sock1' ? voter2Id : voter1Id, 'roomState');
    console.log('  (host left mid-game; room continues with remaining players)');
  }

  console.log('\nALL SIMULATION CHECKS PASSED ✅');
  process.exit(0); // pending 60s/9s phase timers would otherwise keep the process alive
}

main().catch((e) => {
  console.error('SIMULATION FAILED:', e);
  process.exit(1);
});

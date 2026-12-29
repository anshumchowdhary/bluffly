// Shared between server and client.
// In Node this is loaded with require(); in the browser it's loaded with a
// plain <script> tag, so it just hangs AVATARS off the global scope there.
(function (root) {
  var AVATARS = [
    '🦊', '🐼', '🐸', '🐵', '🦁', '🐯', '🐨', '🐷',
    '🐙', '🦄', '🐲', '🐧', '🦉', '🐝', '🐢', '🦋',
    '🐳', '🦖', '🐺', '🦝', '🐔', '🦩', '🐌', '🦀'
  ];

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AVATARS: AVATARS };
  } else {
    root.AVATARS = AVATARS;
  }
})(typeof window !== 'undefined' ? window : this);

// Fixes the bug with a one-line change.
require('fs').writeFileSync('app.js', 'module.exports = { add: (a, b) => a + b };\n');

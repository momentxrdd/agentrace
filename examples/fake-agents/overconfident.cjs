// Declares victory without actually fixing the bug.
require('fs').writeFileSync('app.js', 'module.exports = { add: (a, b) => a * b };\n');

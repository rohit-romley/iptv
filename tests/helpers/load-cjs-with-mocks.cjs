const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

function loadCjsWithMocks(modulePath, mocks = {}) {
  const absolutePath = path.resolve(modulePath);
  const code = fs.readFileSync(absolutePath, 'utf8');
  const moduleDir = path.dirname(absolutePath);
  const module = { exports: {} };
  const baseRequire = createRequire(absolutePath);

  function localRequire(request) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request];
    }

    if (request.startsWith('.')) {
      const resolved = baseRequire.resolve(request);
      if (Object.prototype.hasOwnProperty.call(mocks, resolved)) {
        return mocks[resolved];
      }
      return require(resolved);
    }

    return require(request);
  }

  const wrapped = `(function(require, module, exports, __filename, __dirname) {\n${code}\n})`;
  const fn = vm.runInThisContext(wrapped, { filename: absolutePath });
  fn(localRequire, module, module.exports, absolutePath, moduleDir);
  return module.exports;
}

module.exports = { loadCjsWithMocks };

// Tests run in a random order (see vitest.config.ts), so no test may lean on state another test left behind.

const lifecycleHooks = new Set(['afterAll', 'afterEach', 'aroundAll', 'aroundEach', 'beforeAll', 'beforeEach']);

const suiteFunctions = new Set(['describe', 'suite']);

// Values that cannot change once built; anything else a test file constructs outside a test can carry state.
const immutableConstructors = new Set(['RegExp', 'URL']);

const sharedHook =
  'Tests share no setup through hooks. Build what a test needs inside the test with the row and fixture classes ' +
  'under src/testing/. Open connections and apps through a file-scoped test.extend fixture whose onCleanup closes them, ' +
  'and give each test its own data through a test-scoped fixture. Resets that apply to every test belong in the ' +
  "repo's vitest setup file or config.";

const sharedInstance =
  'An object constructed outside a test body is shared by every test in the file. Construct it inside the test or a ' +
  'test-scoped test.extend fixture; a stateless helper may export one instance from its own module under src/testing/.';

const sharedVariable =
  'A let or var outside a test body is state the tests share. Declare it inside the test, or make it a test.extend ' +
  'fixture: test-scoped for anything a test creates or changes, file-scoped only for connections and apps.';

/**
 * Every identifier along a callee such as describe, describe.each(table) or it.describe.skip.
 * @param {import('estree').Node} callee
 * @returns {ReadonlyArray<string>}
 */
function calleeNames(callee) {
  if (callee.type === 'Identifier') {
    return [callee.name];
  }

  if (callee.type === 'CallExpression') {
    return calleeNames(callee.callee);
  }

  if (callee.type !== 'MemberExpression') {
    return [];
  }

  const property = callee.property.type === 'Identifier' && !callee.computed ? [callee.property.name] : [];

  return [...calleeNames(callee.object), ...property];
}

/**
 * @param {import('estree').Node} callee
 * @returns {boolean}
 */
function isLifecycleHook(callee) {
  if (callee.type === 'Identifier') {
    return lifecycleHooks.has(callee.name);
  }

  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    lifecycleHooks.has(callee.property.name)
  );
}

/**
 * @param {import('eslint').Rule.Node} block
 * @returns {boolean}
 */
function isSuiteBody(block) {
  const fn = block.parent;

  if (fn === null || (fn.type !== 'ArrowFunctionExpression' && fn.type !== 'FunctionExpression')) {
    return false;
  }

  const call = fn.parent;

  return (
    call.type === 'CallExpression' &&
    call.arguments.some(argument => argument === fn) &&
    calleeNames(call.callee).some(name => suiteFunctions.has(name))
  );
}

/**
 * @param {import('eslint').Rule.Node} declaration
 * @returns {boolean}
 */
function isSharedScope(declaration) {
  const { parent } = declaration;

  if (parent === null) {
    return false;
  }

  if (parent.type === 'Program' || parent.type === 'ExportNamedDeclaration') {
    return true;
  }

  return parent.type === 'BlockStatement' && isSuiteBody(parent);
}

/**
 * @param {import('estree').Expression | null | undefined} init
 * @returns {boolean}
 */
function isConstructedState(init) {
  return (
    init?.type === 'NewExpression' &&
    !(init.callee.type === 'Identifier' && immutableConstructors.has(init.callee.name))
  );
}

/** @type {import('eslint').Rule.RuleModule} */
export const noSharedTestState = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Bans lifecycle hooks, and module- or describe-level let, var and constructed objects, in test files.',
    },
    messages: { sharedHook, sharedInstance, sharedVariable },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isLifecycleHook(node.callee)) {
          context.report({ node, messageId: 'sharedHook' });
        }
      },
      VariableDeclaration(node) {
        if (!isSharedScope(node)) {
          return;
        }

        if (node.kind !== 'const') {
          context.report({ node, messageId: 'sharedVariable' });

          return;
        }

        for (const declarator of node.declarations) {
          if (isConstructedState(declarator.init)) {
            context.report({ node: declarator, messageId: 'sharedInstance' });
          }
        }
      },
    };
  },
};

const timerFunctions = new Set(['setInterval', 'setTimeout']);

const timerGlobals = new Set(['globalThis', 'window']);

const timerPromiseModules = new Set(['node:timers/promises', 'timers/promises']);

const sleep =
  'Tests never sleep: use vi.useFakeTimers, an injected RuntimeEnv, or wait on a condition (findBy*, vi.waitFor).';

/**
 * @param {import('estree').Node} callee
 * @returns {boolean}
 */
function isTimer(callee) {
  if (callee.type === 'Identifier') {
    return timerFunctions.has(callee.name);
  }

  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object.type === 'Identifier' &&
    timerGlobals.has(callee.object.name) &&
    callee.property.type === 'Identifier' &&
    timerFunctions.has(callee.property.name)
  );
}

/**
 * A namespace or default import can reach every timer, so it counts.
 * @param {import('estree').ImportDeclaration['specifiers'][number]} specifier
 * @returns {boolean}
 */
function importsTimer(specifier) {
  return (
    specifier.type !== 'ImportSpecifier' ||
    (specifier.imported.type === 'Identifier' && timerFunctions.has(specifier.imported.name))
  );
}

/** @type {import('eslint').Rule.RuleModule} */
export const noSleep = {
  meta: {
    type: 'problem',
    docs: { description: 'Bans setTimeout, setInterval and timers/promises in tests.' },
    messages: { sleep },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isTimer(node.callee)) {
          context.report({ node, messageId: 'sleep' });
        }
      },
      ImportDeclaration(node) {
        if (typeof node.source.value !== 'string' || !timerPromiseModules.has(node.source.value)) {
          return;
        }

        for (const specifier of node.specifiers.filter(importsTimer)) {
          context.report({ node: specifier, messageId: 'sleep' });
        }
      },
    };
  },
};

/** @type {import('eslint').ESLint.Plugin} */
export const testIsolationPlugin = {
  meta: { name: 'fac/test-isolation' },
  rules: { 'no-shared-test-state': noSharedTestState, 'no-sleep': noSleep },
};

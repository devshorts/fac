const tooManyParameters = 'More than 3 parameters: pass one typed request object instead.';

const readsTheClock = 'Inject RuntimeEnv instead of reading the clock.';

/** @type {Array<{ selector: string; message: string }>} */
export const syntaxRestrictions = [
  {
    selector:
      'CallExpression:matches([callee.name="sleep"], [callee.computed=false][callee.property.name="sleep"], [callee.computed=true][callee.property.value="sleep"])',
    message: 'Wait for a completion event instead of calling sleep.',
  },
  {
    selector:
      'ImportDeclaration:matches([source.value="node:timers/promises"], [source.value="timers/promises"]) > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier, ImportSpecifier[imported.name="setTimeout"], ImportSpecifier[imported.name="setInterval"])',
    message: 'Wait for a completion event. Use TimerScheduler for deadlines and retry backoff.',
  },
  { selector: 'LabeledStatement', message: 'Labels make control flow hard to follow.' },
  { selector: 'FunctionDeclaration[params.length>3]', message: tooManyParameters },
  { selector: 'ArrowFunctionExpression[params.length>3]', message: tooManyParameters },
  {
    selector: 'FunctionExpression[params.length>3]:not(MethodDefinition[kind="constructor"] > FunctionExpression)',
    message: tooManyParameters,
  },
  {
    selector:
      'TSEmptyBodyFunctionExpression[params.length>3]:not(MethodDefinition[kind="constructor"] > TSEmptyBodyFunctionExpression)',
    message: tooManyParameters,
  },
  { selector: 'TSDeclareFunction[params.length>3]', message: tooManyParameters },
  { selector: 'TSMethodSignature[params.length>3]', message: tooManyParameters },
  { selector: 'TSFunctionType[params.length>3]', message: tooManyParameters },
];

/** @type {Array<{ selector: string; message: string }>} */
export const baseRestrictedSyntax = [
  ...syntaxRestrictions,
  { selector: 'NewExpression[callee.name="Date"][arguments.length=0]', message: readsTheClock },
];

/** @type {Array<{ object: string; property: string; message: string }>} */
export const timeRestrictedProperties = [{ object: 'Date', property: 'now', message: readsTheClock }];

export const processEnvRestriction = {
  object: 'process',
  property: 'env',
  message: 'Read process.env only in a *.environment.ts loader and pass typed config down.',
};

export const processArgvRestriction = {
  object: 'process',
  property: 'argv',
  message: 'Read process.argv only in the CLI entry point and parse it with commander.',
};

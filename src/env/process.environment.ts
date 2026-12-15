/** The environment fac was started with. The only code that reads process.env. */
export function processEnvironment(): NodeJS.ProcessEnv {
  return process.env;
}

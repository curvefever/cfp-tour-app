/**
 * A stand-in for `createServerFn` of `@tanstack/react-start`, for tests: `createServerFn(...).inputValidator(fn)
 * .handler(fn)` gives a function a test calls as the client does, `uploadScreenshot({ data })`, which runs the
 * validator and then the handler. Nothing else of the real builder (middleware, other methods) is here.
 */
export function createServerFn(_options?: { method?: string }) {
  return {
    inputValidator<Input, Valid>(validate: (input: Input) => Valid) {
      return {
        handler<Result>(run: (context: { data: Valid }) => Promise<Result>) {
          return async (call: { data: Input }): Promise<Result> => run({ data: validate(call.data) });
        },
      };
    },
  };
}

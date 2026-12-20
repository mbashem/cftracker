/** Carries a stable failure code, a user-facing message, and whether the operation can be retried. */
export class AppError<Code extends string = string> extends Error {
    constructor(readonly code: Code, message: string, readonly retryable: boolean) {
        super(message);
        this.name = "AppError";
    }
}

/** Lets a caller handle an expected failure without catching a rejected promise. */
export type Result<T, Code extends string = string> =
    | Readonly<{ ok: true; value: T }>
    | Readonly<{ ok: false; error: AppError<Code> }>;

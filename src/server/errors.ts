/** Something the request named does not exist, or is not the account's. `createApp` answers it with a 404 problem. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

/** An update was made from a revision that is not the newest anymore. `createApp` answers it with a 409 problem. */
export class StaleRevisionError extends Error {
  constructor(readonly latestRevisionId: string) {
    super(
      "This lesson has a newer revision than the one you started from. Read the lesson again, repeat your change on it, and send it with the new base. Nothing was stored.",
    );
    this.name = "StaleRevisionError";
  }
}

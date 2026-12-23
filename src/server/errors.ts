/** Something the request named does not exist, or is not the account's. `createApp` answers it with a 404 problem. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

/** The call would change a deleted lesson, or send its document again. `createApp` answers it with a 409 problem. */
export class DeletedLessonError extends Error {
  constructor() {
    super(
      "This lesson was deleted. Ask your user to restore it on the page of deleted lessons, which Settings links to. Nothing was stored.",
    );
    this.name = "DeletedLessonError";
  }
}

/** The account has as many lessons as it can have. `createApp` answers it with a 409 problem. */
export class TooManyLessonsError extends Error {
  constructor(limit: number) {
    super(
      `An account can have ${limit} lessons, deleted ones included. Tell your user. A new revision of a lesson still works. Nothing was stored.`,
    );
    this.name = "TooManyLessonsError";
  }
}

/** The account's lessons take as much room as they can. `createApp` answers it with a 409 problem. */
export class LessonsFullError extends Error {
  constructor(bytes: number) {
    super(
      `An account can store ${bytes / 1_000_000} MB of lessons, with every revision and the deleted ones. Tell your user. Nothing was stored.`,
    );
    this.name = "LessonsFullError";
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

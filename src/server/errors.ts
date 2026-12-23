/** Something the request named does not exist, or is not the account's. `createApp` answers it with a 404 problem. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

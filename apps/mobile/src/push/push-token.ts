/**
 * This phone's push token, asked for once and kept for the app's lifetime. Getting it takes two
 * network round trips (Apple or Google, then Expo), often longer than a quick look at the app, so
 * it must not start over each time the app goes to the background or the link is replaced.
 */
export class PushTokenSource {
  private value?: string;
  private pending?: Promise<string>;
  constructor(private readonly request: () => Promise<string>) {}
  get(): Promise<string> {
    if (this.value !== undefined) return Promise.resolve(this.value);
    this.pending ??= this.request()
      .then((token) => {
        this.value = token;
        return token;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
}

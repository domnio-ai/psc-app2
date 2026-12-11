import { startStack } from "./stack";

// Starts the isolated stack once for the whole run; the returned function tears it down.
export default async function globalSetup() {
  const { stop } = await startStack();
  return stop;
}

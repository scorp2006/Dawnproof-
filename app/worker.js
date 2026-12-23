// Runs the quick night away from the page, so pulling the plug really kills it.
import { night } from "./contest.js";

addEventListener("message", ({ data }) => {
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  night({ ...data, tell: (item) => postMessage(item), pause: () => wait(data.pace) })
    .catch((error) => postMessage({ type: "error", text: error.message }));
});

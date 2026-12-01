import readline from "node:readline";
import { stdin as input, stdout as output } from "node:process";

export function askQuestion(message) {
  input.resume();

  const rl = readline.createInterface({ input, output });

  return new Promise((resolve) => {
    let settled = false;

    const finish = (answer) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(answer);
    };

    rl.once("close", () => {
      finish("");
    });

    rl.question(message, (answer) => {
      rl.close();
      finish(answer);
    });
  });
}

export async function promptEnter(message) {
  await askQuestion(`${message}\nEnter 를 누르면 계속합니다: `);
}

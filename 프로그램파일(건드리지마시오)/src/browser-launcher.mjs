function getBaseLaunchOptions() {
  return {
    headless: false,
    viewport: null,
    args: ["--disable-blink-features=AutomationControlled"]
  };
}

function isProfileLockError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("ProcessSingleton") || message.includes("profile directory");
}

export async function launchPersistentAutomationContext(playwright, profileDir) {
  const chromeOptions = {
    ...getBaseLaunchOptions(),
    channel: "chrome"
  };

  try {
    return await playwright.chromium.launchPersistentContext(profileDir, chromeOptions);
  } catch (error) {
    if (isProfileLockError(error)) {
      throw error;
    }

    console.log("Google Chrome 실행에 실패해 Playwright Chromium으로 다시 시도합니다.");
    return playwright.chromium.launchPersistentContext(profileDir, getBaseLaunchOptions());
  }
}

export async function launchTemporaryAutomationBrowser(playwright) {
  const chromeOptions = {
    ...getBaseLaunchOptions(),
    channel: "chrome"
  };

  try {
    return await playwright.chromium.launch(chromeOptions);
  } catch {
    console.log("Google Chrome 실행에 실패해 Playwright Chromium으로 다시 시도합니다.");
    return playwright.chromium.launch(getBaseLaunchOptions());
  }
}

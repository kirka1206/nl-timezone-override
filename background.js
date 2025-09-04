// Принудительная таймзона
const DEFAULT_TZ = "Europe/Amsterdam";
// Версия DevTools протокола
const PROTOCOL_VERSION = "1.3";

// Учет подключенных вкладок
const attached = new Set();

// Страницы, куда подключаться нельзя
const isRestrictedUrl = url => {
  try {
    const u = new URL(url || "");
    return u.protocol === "chrome:" || u.protocol === "chrome-extension:" || u.protocol === "edge:";
  } catch {
    return true;
  }
};

async function ensureAttached(tabId, timezoneId) {
  if (attached.has(tabId)) {
    // На всякий случай повторно применим оверрайд
    try {
      await chrome.debugger.sendCommand({ tabId }, "Emulation.setTimezoneOverride", { timezoneId });
    } catch {}
    return;
  }

  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.url || isRestrictedUrl(tab.url)) return;

    await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
    attached.add(tabId);

    await chrome.debugger.sendCommand(
      { tabId },
      "Emulation.setTimezoneOverride",
      { timezoneId }
    );
  } catch (e) {
    // Бывает, что вкладка недоступна или защищена политиками сайта
    // Игнорируем ошибку, чтобы не зашумлять логи
  }
}

function detach(tabId) {
  if (!attached.has(tabId)) return;
  try {
    chrome.debugger.detach({ tabId }, () => {
      attached.delete(tabId);
    });
  } catch {
    attached.delete(tabId);
  }
}

async function applyToAllOpenTabs() {
  const { enabled, timezoneId } = await chrome.storage.local.get({
    enabled: true,
    timezoneId: DEFAULT_TZ
  });
  if (!enabled) return;

  const tabs = await chrome.tabs.query({
    url: ["http://*/*", "https://*/*", "file://*/*"]
  });

  for (const t of tabs) {
    await ensureAttached(t.id, timezoneId);
  }
}

// Стартовые значения
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.set({ enabled: true, timezoneId: DEFAULT_TZ });
  await applyToAllOpenTabs();
});

chrome.runtime.onStartup.addListener(async () => {
  await applyToAllOpenTabs();
});

// Переход по адресу в верхнем фрейме
chrome.webNavigation.onCommitted.addListener(async details => {
  if (details.frameId !== 0) return;
  const { enabled, timezoneId } = await chrome.storage.local.get({
    enabled: true,
    timezoneId: DEFAULT_TZ
  });
  if (!enabled) return;
  await ensureAttached(details.tabId, timezoneId);
});

// Закрытие вкладки
chrome.tabs.onRemoved.addListener(tabId => {
  detach(tabId);
});

// Если отладка сорвалась, чистим состояние
chrome.debugger.onDetach.addListener(source => {
  if (source && typeof source.tabId === "number") {
    attached.delete(source.tabId);
  }
});

// Кнопка on/off
chrome.action.onClicked.addListener(async () => {
  const { enabled } = await chrome.storage.local.get({ enabled: true });
  const next = !enabled;
  await chrome.storage.local.set({ enabled: next });

  if (next) {
    await applyToAllOpenTabs();
    await chrome.action.setTitle({ title: "NL Timezone On" });
  } else {
    for (const id of Array.from(attached)) detach(id);
    await chrome.action.setTitle({ title: "NL Timezone Off" });
  }
});

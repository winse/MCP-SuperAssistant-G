// Copyright (c) 2026 andrewngcanton-gif
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * ChatGPT conversation identity regression coverage.
 *
 * Real manual Run card -> mock mcpClient.callTool -> completion -> real AutomationService +
 * ChatGPTAdapter -> the adapter's actual Send click. Asserts the user-visible outcome (sent text,
 * click counts, chip/history state) rather than internal gate state.
 *
 * Positive: the site's own `/` -> `/c/<id>` first-ID allocation while the result is pending (both
 * while the tool is in flight and between completion and the delayed auto-insert/auto-submit)
 * must deliver and send the result exactly once.
 *
 * Negative: an explicit navigation (history link, back/forward, or hopping between concrete chat
 * ids) while the result is pending must not send anything into the destination or write its
 * history, even when the composer element is retained.
 */

import { ChatGPTAdapter } from '@src/plugins/adapters/chatgpt.adapter';
import { BaseSidebarManager } from '@src/components/sidebar/base/BaseSidebarManager';
import { inputChips } from '@src/services/input-chips';
import { automationService } from '@src/services/automation.service';
import { stopStalledStreamDetection } from '@src/render_prescript/src/observer/stalledStreamHandler';
import {
  abruptlyEndedStreams,
  completedStreams,
  streamingObservers,
  streamingLastUpdated,
} from '@src/render_prescript/src/observer/streamObserver';
import { useUIStore } from '@src/stores/ui.store';
import { useToolStore } from '@src/stores/tool.store';
import { useAdapterStore } from '@src/stores/adapter.store';
import {
  renderFunctionCall,
  renderedFunctionBlocks,
  performanceCleanup,
} from '@src/render_prescript/src/renderer/functionBlock';
import {
  initializeChatGptTurnGate,
  resetChatGptTurnGateForTests,
} from '@src/render_prescript/src/provenance/chatgptTurnGate';

declare global {
  interface Window {
    __setMockHost: (h: string) => void;
    __setMockPath: (p: string) => void;
    __testResults?: Array<{ name: string; pass: boolean; error?: string }>;
    __testsDone?: boolean;
  }
}

const HISTORY_STORAGE_KEY = 'mcp_url_based_function_history';

const results: Array<{ name: string; pass: boolean; error?: string }> = [];
const assert = (cond: unknown, msg: string): void => {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface ChatGptPage {
  main: HTMLElement;
  editor: HTMLElement;
  sendButton: HTMLButtonElement;
  sentMessages: string[];
}

function mountChatGptPage(): ChatGptPage {
  document.body.innerHTML = '';
  const main = document.createElement('main');
  const form = document.createElement('form');
  const editor = document.createElement('div');
  editor.id = 'prompt-textarea';
  editor.setAttribute('contenteditable', 'true');
  Object.assign(editor.style, { width: '320px', height: '40px', display: 'block' });

  const sendButton = document.createElement('button');
  sendButton.type = 'button';
  sendButton.setAttribute('data-testid', 'send-button');
  sendButton.setAttribute('aria-label', 'Send prompt');
  Object.assign(sendButton.style, { width: '36px', height: '36px', display: 'inline-block' });

  const sentMessages: string[] = [];
  const syncButton = () => {
    sendButton.disabled = !(editor.textContent || '').trim();
  };
  editor.addEventListener('input', syncButton);
  // Stand-in for ProseMirror's native paste handler used by ChatGPTAdapter.insertText.
  editor.addEventListener('paste', (event: Event) => {
    const text = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
    if (!text) return;
    event.preventDefault();
    editor.textContent = (editor.textContent || '') + text;
    syncButton();
  });
  sendButton.addEventListener('click', () => {
    if (sendButton.disabled) return;
    sentMessages.push(editor.textContent || '');
    editor.textContent = '';
    syncButton();
  });

  syncButton();
  form.append(editor, sendButton);
  main.appendChild(form);
  document.body.appendChild(main);
  return { main, editor, sendButton, sentMessages };
}

function setupChatGptAdapter(): ChatGPTAdapter {
  const adapter = new ChatGPTAdapter();
  const noop = () => {};
  (adapter as any).context = {
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    eventBus: { emit: noop, on: noop, off: noop },
    stores: { ui: useUIStore.getState(), tool: useToolStore.getState() },
  };
  useUIStore.setState(state => ({
    ...state,
    preferences: {
      ...state.preferences,
      autoExecute: false,
      autoInsert: true,
      autoSubmit: true,
      autoDiscovery: true,
      autoExecuteDelay: 0,
      autoInsertDelay: 0,
      autoSubmitDelay: 0,
    },
  }));
  useToolStore.setState(state => ({
    ...state,
    availableTools: [{ name: 'run_shell', description: 'Run shell', schema: '{}' }],
    enabledTools: new Set(['run_shell']),
  }));
  useAdapterStore.setState(state => ({
    ...state,
    activeAdapterName: adapter.name,
    lastAdapterError: null,
    getActiveAdapter: () => ({
      plugin: adapter,
      instance: adapter,
      status: 'active',
    }),
  }) as any);
  return adapter;
}

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    localStorage.clear();
    performanceCleanup.clearAllCaches();
    (window as any).__mcpExecPending = 0;
    (window as any).__mcpAutoExecScheduled = 0;
    renderedFunctionBlocks.clear();
    inputChips.teardown();
    automationService.cleanup();
    stopStalledStreamDetection();
    abruptlyEndedStreams.clear();
    completedStreams.clear();
    streamingObservers.forEach(o => o.disconnect());
    streamingObservers.clear();
    streamingLastUpdated.clear();
    resetChatGptTurnGateForTests();
    await fn();
    results.push({ name, pass: true });
  } catch (err: any) {
    results.push({ name, pass: false, error: err?.stack || String(err) });
  } finally {
    delete (window as any).mcpClient;
    delete (window as any).__mcpAutomationState;
    performanceCleanup.clearAllCaches();
    (window as any).__mcpExecPending = 0;
    (window as any).__mcpAutoExecScheduled = 0;
    inputChips.teardown();
    automationService.cleanup();
    stopStalledStreamDetection();
    resetChatGptTurnGateForTests();
  }
}

const chipIsPresent = (): boolean =>
  !!document.getElementById('mcp-input-chips-host')?.shadowRoot?.querySelector('.chip');

const storedHistory = (): string => localStorage.getItem(HISTORY_STORAGE_KEY) || '';

/**
 * Run one manual tool card on the mounted page and return handles the caller uses to drive the
 * route transition at a precise stage.
 */
async function startManualRun(page: ChatGptPage, opts: { callId: number; payload: string; autoInsertDelay?: number }) {
  setupChatGptAdapter();
  // setupChatGptAdapter resets the automation preferences, so the delay is applied after it.
  useUIStore.setState(state => ({
    ...state,
    preferences: { ...state.preferences, autoInsertDelay: opts.autoInsertDelay ?? 0 },
  }));
  await automationService.initialize();
  await automationService.updateAutomationStateOnWindow();

  let calls = 0;
  let releaseTool!: () => void;
  const held = new Promise<void>(resolve => {
    releaseTool = resolve;
  });
  (window as any).mcpClient = {
    isReady: () => true,
    callTool: async () => {
      calls++;
      await held;
      return opts.payload;
    },
  };

  const pre = document.createElement('pre');
  pre.textContent = [
    JSON.stringify({ type: 'function_call_start', name: 'run_shell', call_id: opts.callId }),
    JSON.stringify({ type: 'parameter', key: 'command', value: `fixture-${opts.callId}` }),
    JSON.stringify({ type: 'function_call_end', call_id: opts.callId }),
  ].join('\n');
  page.main.appendChild(pre);
  assert(renderFunctionCall(pre, { current: false }), 'production run card failed to render');

  const events: string[] = [];
  const listener = (evt: Event) => {
    const detail = (evt as CustomEvent).detail;
    if (String(detail?.callId) === String(opts.callId)) events.push(String(detail.result));
  };
  document.addEventListener('mcp:tool-execution-complete', listener);

  const button = document.querySelector<HTMLButtonElement>('.execute-button');
  assert(button, 'run control absent');
  button!.click();

  const deadline = performance.now() + 2500;
  while (calls === 0 && performance.now() < deadline) await sleep(25);
  assert(calls === 1, `tool should run exactly once, got ${calls}`);

  return {
    calls: () => calls,
    events,
    release: releaseTool,
    dispose: () => document.removeEventListener('mcp:tool-execution-complete', listener),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!predicate() && performance.now() < deadline) await sleep(40);
  assert(predicate(), `timed out waiting for ${label}`);
}

async function main() {
  window.__setMockHost('chatgpt.com');

  await runTest('ChatGPT: assigned conversation URL delivers and sends the tool result exactly once', async () => {
    window.__setMockPath('/c/already-assigned');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    const run = await startManualRun(page, { callId: 4101, payload: 'STABLE_RESULT_4101' });
    try {
      // Stage 1: tool in flight — nothing delivered, nothing sent.
      await sleep(200);
      assert(run.events.length === 0, `no delivery before completion, got ${run.events.length}`);
      assert(page.sentMessages.length === 0, `no send before completion, got ${page.sentMessages.length}`);

      run.release();

      // Stage 2: completion delivered, result inserted, still unsent.
      await waitFor(() => run.events.length > 0, 3000, 'tool-execution-complete');
      assert(run.events[0].includes('STABLE_RESULT_4101'), `event missing result: ${run.events[0]}`);
      assert(page.sentMessages.length === 0, 'must not send at completion stage');
      assert(chipIsPresent() || (page.editor.textContent || '').includes('STABLE_RESULT_4101'), 'result was not inserted');

      // Stage 3: exactly one reply containing the result.
      await waitFor(() => page.sentMessages.length > 0, 6000, 'auto submit');
      await sleep(300);
      assert(run.calls() === 1, `tool ran ${run.calls()} times`);
      assert(run.events.length === 1, `expected 1 delivery event, got ${run.events.length}`);
      assert(page.sentMessages.length === 1, `expected 1 send, got ${page.sentMessages.length}`);
      assert(page.sentMessages[0].includes('STABLE_RESULT_4101'), 'sent text missing the result');
      assert(storedHistory().includes('4101'), 'execution history was not persisted');
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: site first-ID allocation while the tool runs keeps one delivery and one reply', async () => {
    window.__setMockPath('/');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    initializeChatGptTurnGate();
    const run = await startManualRun(page, { callId: 4201, payload: 'FIRST_ID_INFLIGHT_4201' });
    try {
      assert(window.location.pathname === '/', `expected landing route, got ${window.location.pathname}`);
      window.__setMockPath('/c/first-id');
      // Let the route tracker observe the site's own assignment.
      await sleep(250);
      assert(run.events.length === 0, 'nothing may be delivered while the tool is still running');

      run.release();

      await waitFor(() => page.sentMessages.length > 0, 7000, 'auto submit after first-ID allocation');
      await sleep(300);
      assert(run.calls() === 1, `tool ran ${run.calls()} times`);
      assert(run.events.length === 1, `expected 1 delivery event, got ${run.events.length}`);
      assert(page.sentMessages.length === 1, `expected 1 send, got ${page.sentMessages.length}`);
      assert(page.sentMessages[0].includes('FIRST_ID_INFLIGHT_4201'), 'sent text missing the result');
      assert(window.location.pathname === '/c/first-id', `sent on unexpected route ${window.location.pathname}`);
      assert(!chipIsPresent(), 'result chip was not consumed by the send');
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: first-ID allocation between completion and delayed insert/submit still replies once', async () => {
    window.__setMockPath('/');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    initializeChatGptTurnGate();
    const run = await startManualRun(page, {
      callId: 4301,
      payload: 'FIRST_ID_DELAYED_4301',
      autoInsertDelay: 0.5,
    });
    try {
      run.release();
      await waitFor(() => run.events.length > 0, 3000, 'tool-execution-complete');
      assert(page.sentMessages.length === 0, 'must not send before the delayed insert');

      // The site assigns the first chat id while the delayed insert/submit is still pending.
      window.__setMockPath('/c/first-id');
      await sleep(250);

      await waitFor(() => page.sentMessages.length > 0, 7000, 'delayed auto submit');
      await sleep(300);
      assert(run.calls() === 1, `tool ran ${run.calls()} times`);
      assert(run.events.length === 1, `expected 1 delivery event, got ${run.events.length}`);
      assert(page.sentMessages.length === 1, `expected 1 send, got ${page.sentMessages.length}`);
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: explicit history navigation while the tool runs never sends the stale result', async () => {
    window.__setMockPath('/');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    initializeChatGptTurnGate();

    const aside = document.createElement('aside');
    const link = document.createElement('a');
    link.setAttribute('href', '/c/history-target');
    link.textContent = 'Saved conversation';
    link.addEventListener('click', event => {
      event.preventDefault();
      window.history.pushState({}, '', '/c/history-target');
    });
    aside.appendChild(link);
    document.body.appendChild(aside);

    const run = await startManualRun(page, { callId: 4401, payload: 'NAV_INFLIGHT_4401' });
    try {
      link.click();
      await waitFor(() => window.location.pathname === '/c/history-target', 1500, 'history navigation');
      run.release();

      await sleep(2500);
      assert(run.calls() === 1, `tool ran ${run.calls()} times`);
      assert(run.events.length === 0, `stale delivery must be suppressed, got ${run.events.length}`);
      assert(page.sentMessages.length === 0, `stale result was sent ${page.sentMessages.length} time(s)`);
      assert(!chipIsPresent(), 'stale result chip leaked into the destination');
      assert(!(page.editor.textContent || '').includes('NAV_INFLIGHT_4401'), 'stale result leaked into the destination composer');
      assert(!storedHistory().includes('/c/history-target'), 'destination history was written');
      assert(!storedHistory().includes('4401'), 'stale invocation was persisted');
      // The result is still shown locally on the card it belongs to.
      assert((document.body.textContent || '').includes('NAV_INFLIGHT_4401'), 'completed result was not displayed locally');
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: explicit navigation after completion (same composer) still blocks the delayed send', async () => {
    window.__setMockPath('/');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    initializeChatGptTurnGate();

    const aside = document.createElement('aside');
    const row = document.createElement('div');
    row.setAttribute('role', 'listitem');
    row.setAttribute('data-test-id', 'conversation-row-history');
    const rowButton = document.createElement('button');
    rowButton.type = 'button';
    rowButton.textContent = 'Older conversation';
    rowButton.addEventListener('click', () => {
      window.history.pushState({}, '', '/c/history-target');
    });
    row.appendChild(rowButton);
    aside.appendChild(row);
    document.body.appendChild(aside);

    const run = await startManualRun(page, {
      callId: 4501,
      payload: 'NAV_POSTCOMPLETE_4501',
      autoInsertDelay: 0.5,
    });
    try {
      run.release();
      await waitFor(() => run.events.length > 0, 3000, 'tool-execution-complete');
      // Same mounted page and composer: only the explicit navigation gesture distinguishes it.
      rowButton.click();
      await waitFor(() => window.location.pathname === '/c/history-target', 1500, 'history navigation');

      await sleep(2500);
      assert(page.sentMessages.length === 0, `stale result was sent ${page.sentMessages.length} time(s)`);
      assert(!chipIsPresent(), 'stale result chip survived navigation');
      assert(!(page.editor.textContent || '').includes('NAV_POSTCOMPLETE_4501'), 'stale result leaked into the destination composer');
      assert(!storedHistory().includes('/c/history-target'), 'destination history was written');
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: hopping from one concrete chat id to another never sends the old result', async () => {
    window.__setMockPath('/c/chat-a');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    initializeChatGptTurnGate();
    const run = await startManualRun(page, { callId: 4601, payload: 'HOP_4601' });
    try {
      window.history.pushState({}, '', '/c/chat-b');
      await waitFor(() => window.location.pathname === '/c/chat-b', 1500, 'chat hop');
      run.release();

      await sleep(2500);
      assert(run.calls() === 1, `tool ran ${run.calls()} times`);
      assert(run.events.length === 0, `stale delivery must be suppressed, got ${run.events.length}`);
      assert(page.sentMessages.length === 0, `stale result was sent ${page.sentMessages.length} time(s)`);
      assert(!chipIsPresent(), 'stale result chip survived the hop');
      assert(!storedHistory().includes('/c/chat-b'), 'destination history was written');
    } finally {
      run.dispose();
    }
  });

  await runTest('ChatGPT: a replacement composer does not inherit a pending first-turn result', async () => {
    window.__setMockPath('/');
    const page = mountChatGptPage();
    resetChatGptTurnGateForTests();
    const run = await startManualRun(page, { callId: 4801, payload: 'REPLACED_EDITOR_4801' });
    try {
      // Routers can keep the old editor mounted while the new one is active.
      page.editor.removeAttribute('id');
      const replacement = document.createElement('div');
      replacement.id = 'prompt-textarea';
      replacement.contentEditable = 'true';
      page.main.prepend(replacement);
      window.history.replaceState({}, '', '/c/other-thread');
      run.release();
      await waitFor(() => !!page.main.textContent?.includes('REPLACED_EDITOR_4801'), 3000, 'tool result on its card');
      await sleep(1200);
      assert(!run.events.length && !page.sentMessages.length, 'old result delivered to a replacement composer');
      assert(!chipIsPresent() && !replacement.textContent, 'old result inserted for the replacement composer');
    } finally {
      run.dispose();
    }
  });

  for (const changeAt of ['selectionchange', 'paste'] as const) {
    await runTest('ChatGPT: navigation during ' + changeAt + ' cannot write or send into the destination', async () => {
      window.__setMockPath('/c/source');
      const page = mountChatGptPage();
      resetChatGptTurnGateForTests();
      const run = await startManualRun(page, { callId: 4802, payload: 'SOURCE_ONLY_4802' });
      const destinationDraft = 'existing draft in the destination';
      const openDestination = () => {
        window.history.pushState({}, '', '/c/destination');
        page.editor.textContent = destinationDraft;
        page.editor.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const target = changeAt === 'paste' ? page.editor : document;
      target.addEventListener(changeAt, openDestination, { once: true });
      try {
        run.release();
        await waitFor(() => window.location.pathname === '/c/destination', 6500, 'navigation during chip expansion');
        await sleep(850);
        assert(run.events.length === 1, 'result should already have completed in the source chat');
        assert(!page.sentMessages.length, 'extension sent the destination draft');
        assert(page.editor.textContent === destinationDraft, 'extension changed the destination draft');
        assert(!chipIsPresent(), 'stale chip leaked into the destination');
      } finally {
        target.removeEventListener(changeAt, openDestination);
        run.dispose();
      }
    });
  }

  await runTest('non-ChatGPT host keeps its existing automation and drop-on-route-change behavior', async () => {
    window.__setMockHost('claude.ai');

    window.__setMockPath('/chat/stable');
    const stablePage = mountChatGptPage();
    resetChatGptTurnGateForTests();
    const stableRun = await startManualRun(stablePage, { callId: 4701, payload: 'GENERIC_STABLE_4701' });
    try {
      stableRun.release();
      await waitFor(() => stablePage.sentMessages.length > 0, 6000, 'generic host auto submit');
      await sleep(300);
      assert(stableRun.events.length === 1, `expected 1 delivery event, got ${stableRun.events.length}`);
      assert(stablePage.sentMessages.length === 1, `expected 1 send, got ${stablePage.sentMessages.length}`);
      assert(stablePage.sentMessages[0].includes('GENERIC_STABLE_4701'), 'generic host sent text missing the result');
    } finally {
      stableRun.dispose();
    }

    inputChips.teardown();
    automationService.cleanup();
    window.__setMockPath('/chat/start');
    const movedPage = mountChatGptPage();
    resetChatGptTurnGateForTests();
    const movedRun = await startManualRun(movedPage, { callId: 4702, payload: 'GENERIC_MOVED_4702' });
    try {
      window.history.pushState({}, '', '/chat/other');
      movedRun.release();
      await sleep(2500);
      assert(movedRun.events.length === 0, `generic host must drop on route change, got ${movedRun.events.length}`);
      assert(movedPage.sentMessages.length === 0, `generic host sent ${movedPage.sentMessages.length} time(s) after route change`);
    } finally {
      movedRun.dispose();
    }
  });

  await runTest('ChatGPT: MCP button injects next to localized Chinese plus button wrapped in Radix span inside [grid-area:leading]', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/');
    document.body.innerHTML = `
      <main>
        <form data-type="unified-composer">
          <div class="grid">
            <div class="[grid-area:leading]">
              <span class="flex" data-state="closed">
                <button type="button" class="composer-btn" aria-label="添加文件等" aria-haspopup="menu" aria-expanded="false">+</button>
              </span>
            </div>
            <div class="[grid-area:primary]">
              <div id="prompt-textarea" contenteditable="true" role="textbox"></div>
            </div>
            <div class="[grid-area:trailing]">
              <button type="submit" aria-label="发送提示">Send</button>
            </div>
          </div>
        </form>
      </main>
    `;
    const adapter = setupChatGptAdapter();
    adapter.injectMCPPopoverManually();
    const container = document.getElementById('mcp-popover-container');
    const leading = document.querySelector('[class*="[grid-area:leading]"]');
    const spanWrapper = leading?.querySelector('span');
    assert(container, 'MCP button container was not injected');
    assert(container?.parentElement === leading, 'MCP button should sit inside [grid-area:leading] rather than inside Radix span');
    assert(spanWrapper?.nextElementSibling === container, 'MCP button should be inserted right after the + button span wrapper');
    assert(!spanWrapper?.contains(container!), 'MCP button must not be nested inside Radix tooltip trigger span');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: late-2026 form[data-chatgpt-composer] without #prompt-textarea or data-testid injects MCP button and supports insert/submit', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/c/new-composer-2026');
    document.body.innerHTML = `
      <main>
        <form data-chatgpt-composer="true">
          <div class="composer-shell">
            <div class="actions-left">
              <button type="button" aria-label="附加內容" aria-haspopup="menu">+</button>
            </div>
            <div data-composer-markdown="true" contenteditable="true" role="textbox"></div>
            <div class="actions-right">
              <button type="submit" aria-label="傳送">Send</button>
            </div>
          </div>
        </form>
      </main>
    `;
    const editor = document.querySelector<HTMLElement>('form[data-chatgpt-composer] [contenteditable="true"]')!;
    const sendBtn = document.querySelector<HTMLButtonElement>('form[data-chatgpt-composer] button[type="submit"]')!;
    Object.assign(sendBtn.style, { width: '36px', height: '36px', display: 'inline-block' });
    const sent: string[] = [];
    editor.addEventListener('paste', (event: Event) => {
      const text = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      event.preventDefault();
      editor.textContent = (editor.textContent || '') + text;
    });
    sendBtn.addEventListener('click', () => {
      sent.push(editor.textContent || '');
    });

    const adapter = setupChatGptAdapter();
    adapter.injectMCPPopoverManually();
    const container = document.getElementById('mcp-popover-container');
    assert(container, 'MCP button container was not injected on form[data-chatgpt-composer]');
    assert(container?.parentElement?.classList.contains('actions-left'), 'MCP button should be placed beside the menu button');

    const inserted = await adapter.insertText('hello from new composer');
    assert(inserted, 'insertText failed on form[data-chatgpt-composer]');
    assert(chipIsPresent() || (editor.textContent || '').includes('hello from new composer'), 'editor missing inserted text or chip');

    const submitted = await adapter.submitForm();
    assert(submitted, 'submitForm failed on form[data-chatgpt-composer]');
    assert(sent.length === 1 && sent[0].includes('hello from new composer'), 'submitForm did not click button[type="submit"]');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: logged-out composer places MCP button before localized dictation/trailing button', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/');
    document.body.innerHTML = `
      <main>
        <form data-logged-out="true">
          <div class="[grid-area:leading]">
            <button type="button" aria-label="添加文件等">+</button>
          </div>
          <textarea id="mobile-composer-prompt"></textarea>
          <div class="[grid-area:trailing]">
            <button type="button" aria-label="开始语音输入">Mic</button>
          </div>
        </form>
      </main>
    `;
    const adapter = setupChatGptAdapter();
    adapter.injectMCPPopoverManually();
    const container = document.getElementById('mcp-popover-container');
    const trailing = document.querySelector('[class*="[grid-area:trailing]"]');
    const micBtn = trailing?.querySelector('button');
    assert(container, 'MCP button container not injected in logged-out composer');
    assert(container?.parentElement === trailing, 'logged-out MCP button should be in trailing area');
    assert(container?.nextElementSibling === micBtn, 'logged-out MCP button should sit before the dictation button');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: structural composer fallback injects MCP button even without testids, grid classes, or known aria-labels', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/');
    document.body.innerHTML = `
      <main>
        <form data-chatgpt-composer="true">
          <div contenteditable="true" role="textbox"></div>
          <div class="toolbar">
            <button type="button" aria-label="Unknown Localized Label">Attach</button>
            <button type="submit" aria-label="Unknown Send">Go</button>
          </div>
        </form>
      </main>
    `;
    const adapter = setupChatGptAdapter();
    adapter.injectMCPPopoverManually();
    const container = document.getElementById('mcp-popover-container');
    const toolbar = document.querySelector('.toolbar');
    assert(container, 'structural fallback failed to inject MCP button');
    assert(container?.parentElement === toolbar, 'MCP button should be injected inside composer toolbar');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: MutationObserver re-injects MCP button after composer DOM replacement', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/c/reinject-test');
    document.body.innerHTML = `
      <main>
        <form data-chatgpt-composer="true">
          <div class="[grid-area:leading]">
            <button type="button" aria-label="添加文件等">+</button>
          </div>
          <div contenteditable="true" role="textbox"></div>
        </form>
      </main>
    `;
    const adapter = setupChatGptAdapter();
    await adapter.activate();
    await waitFor(() => !!document.getElementById('mcp-popover-container'), 2000, 'initial MCP button injection');

    // Simulate React unmounting and re-rendering the composer
    document.getElementById('mcp-popover-container')?.remove();
    const markerNode = document.createElement('span');
    document.querySelector('form')?.appendChild(markerNode);

    await waitFor(() => !!document.getElementById('mcp-popover-container'), 2000, 're-injected MCP button');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: isSupported covers main, conversation, GPT, project, and codex routes', async () => {
    const adapter = setupChatGptAdapter();
    window.__setMockHost('chatgpt.com');
    for (const p of ['/', '/c/abc-123', '/g/g-p-123/project', '/codex', '/share/xyz']) {
      window.__setMockPath(p);
      assert(adapter.isSupported() === true, `expected isSupported() true for ${p}`);
    }
    window.__setMockHost('example.com');
    window.__setMockPath('/');
    assert(adapter.isSupported() === false, 'expected isSupported() false for non-ChatGPT host');
    window.__setMockHost('chatgpt.com');
  });

  await runTest('ChatGPT: large paste converted to Pasted-text attachment card consumes chips once and waits for Send button to re-enable', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/c/pasted-text-card');
    document.body.innerHTML = `
      <main>
        <form data-chatgpt-composer="true">
          <div class="attachments"></div>
          <div data-composer-markdown="true" contenteditable="true" role="textbox">继续</div>
          <button type="submit" aria-label="发送提示">Send</button>
        </form>
      </main>
    `;
    const form = document.querySelector<HTMLFormElement>('form[data-chatgpt-composer]')!;
    const attachments = form.querySelector<HTMLElement>('.attachments')!;
    const editor = form.querySelector<HTMLElement>('[contenteditable="true"]')!;
    const sendBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    Object.assign(sendBtn.style, { width: '36px', height: '36px', display: 'inline-block' });

    let pastedCards = 0;
    let sendClicks = 0;
    editor.addEventListener('paste', (event: Event) => {
      const text = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      event.preventDefault();
      // Simulate ChatGPT converting large paste into a "粘贴的文本" attachment card
      // without growing editor.textContent, while disabling Send during async processing.
      pastedCards++;
      const card = document.createElement('div');
      card.className = 'pasted-text-card';
      card.textContent = `${text.slice(0, 20)} 正在添加粘贴的文本...`;
      attachments.appendChild(card);
      sendBtn.disabled = true;
      setTimeout(() => {
        card.textContent = `${text.slice(0, 20)} 粘贴的文本`;
        sendBtn.disabled = false;
      }, 350);
    });
    sendBtn.addEventListener('click', () => {
      if (sendBtn.disabled) return;
      sendClicks++;
    });

    const adapter = setupChatGptAdapter();
    const captured1 = await adapter.insertText('<function_result>RESULT_ONE_27K</function_result>', { source: 'tool-result', label: '工具结果#1' });
    const captured2 = await adapter.insertText('<function_result>RESULT_TWO_13K</function_result>', { source: 'tool-result', label: '工具结果#2' });
    assert(captured1 && captured2, 'tool results should be captured as chips');
    assert(chipIsPresent(), 'chips should be present before submit');

    const submitted = await adapter.submitForm();
    assert(submitted, 'submitForm should succeed after waiting for pasted-text attachment to finish');
    assert(pastedCards === 1, `expected exactly 1 pasted-text card, got ${pastedCards}`);
    assert(sendClicks === 1, `expected exactly 1 send click, got ${sendClicks}`);
    assert(!chipIsPresent(), 'chips must be consumed and not restored after pasted-text card succeeded');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: manual Send click with pending chips and Pasted-text attachment sends once without duplicating cards', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/c/pasted-text-manual');
    document.body.innerHTML = `
      <main>
        <form data-chatgpt-composer="true">
          <div class="attachments"></div>
          <div data-composer-markdown="true" contenteditable="true" role="textbox">继续</div>
          <button type="submit" aria-label="发送提示">Send</button>
        </form>
      </main>
    `;
    const form = document.querySelector<HTMLFormElement>('form[data-chatgpt-composer]')!;
    const attachments = form.querySelector<HTMLElement>('.attachments')!;
    const editor = form.querySelector<HTMLElement>('[contenteditable="true"]')!;
    const sendBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    Object.assign(sendBtn.style, { width: '36px', height: '36px', display: 'inline-block' });

    let pastedCards = 0;
    let sendClicks = 0;
    editor.addEventListener('paste', (event: Event) => {
      const text = (event as ClipboardEvent).clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      event.preventDefault();
      pastedCards++;
      const card = document.createElement('div');
      card.textContent = '正在添加粘贴的文本...';
      attachments.appendChild(card);
      sendBtn.disabled = true;
      setTimeout(() => {
        card.textContent = '粘贴的文本';
        sendBtn.disabled = false;
      }, 250);
    });
    sendBtn.addEventListener('click', () => {
      if (sendBtn.disabled) return;
      sendClicks++;
    });

    const adapter = setupChatGptAdapter();
    await adapter.insertText('<function_result>LARGE_MANUAL_PAYLOAD</function_result>', { source: 'tool-result', label: '工具结果#1' });
    assert(chipIsPresent(), 'chip should be present before manual send click');

    const clickEv = new MouseEvent('click', { bubbles: true, cancelable: true });
    (clickEv as any).__simTrusted = true;
    sendBtn.dispatchEvent(clickEv);
    await waitFor(() => sendClicks === 1, 4000, 'manual send after pasted-text card');
    await sleep(200);
    assert(pastedCards === 1, `expected 1 pasted-text card on manual send, got ${pastedCards}`);
    assert(sendClicks === 1, `expected 1 send click on manual send, got ${sendClicks}`);
    assert(!chipIsPresent(), 'chip must remain consumed after manual send');
    await adapter.cleanup();
  });

  await runTest('ChatGPT: push content mode shrinks body, clamps w-screen/fixed elements, and mounts shadow host on <html>', async () => {
    window.__setMockHost('chatgpt.com');
    window.__setMockPath('/c/push-mode-test');
    document.body.innerHTML = '<div class="w-screen h-screen"><header style="position:fixed;right:0;top:0">Share</header></div>';

    class TestSidebarManager extends BaseSidebarManager {
      protected createSidebarContent() { return null; }
      public refreshContent() {}
      public showWithToolOutputs() {}
    }

    const mgr = new TestSidebarManager('chatgpt');
    await mgr.initialize();
    const host = mgr.getShadowHost();
    assert(host, 'shadow host should be created');
    assert(host!.parentElement === document.documentElement, 'shadow host must be mounted on <html> as sibling of <body>');

    // Expanded push mode (320px)
    mgr.setPushContentMode(true, 320, false);
    assert(document.documentElement.classList.contains('push-mode-enabled'), 'push-mode-enabled class missing');
    assert(document.documentElement.classList.contains('push-mode-fixed-cb'), 'push-mode-fixed-cb class missing on chatgpt.com');
    assert(document.documentElement.style.getPropertyValue('--sidebar-width-mcp') === '320px', 'CSS var should be 320px');
    assert(document.body.style.width === 'calc(100vw - 320px)', `expected body width calc(100vw - 320px), got ${document.body.style.width}`);
    assert(document.body.style.marginRight === '320px', `expected body marginRight 320px, got ${document.body.style.marginRight}`);
    const styleEl = document.getElementById('mcp-sidebar-push-styles');
    assert(styleEl && styleEl.textContent?.includes('push-mode-fixed-cb') && styleEl.textContent?.includes('w-screen'), 'push mode stylesheet missing fixed-cb / w-screen rules');

    // Minimized push mode (56px)
    mgr.setPushContentMode(true, 56, true);
    assert(document.documentElement.classList.contains('sidebar-collapsed'), 'sidebar-collapsed class missing when minimized');
    assert(document.documentElement.style.getPropertyValue('--sidebar-width-mcp') === '56px', 'CSS var should be 56px when minimized');
    assert(document.body.style.width === 'calc(100vw - 56px)', `expected body width calc(100vw - 56px), got ${document.body.style.width}`);
    assert(document.body.style.marginRight === '56px', `expected body marginRight 56px, got ${document.body.style.marginRight}`);

    // Resize update (400px)
    mgr.setPushContentMode(true, 320, false);
    mgr.updatePushModeStyles(400);
    assert(document.body.style.width === 'calc(100vw - 400px)', `expected body width calc(100vw - 400px), got ${document.body.style.width}`);
    assert(document.body.style.marginRight === '400px', `expected body marginRight 400px, got ${document.body.style.marginRight}`);

    // Disable push mode -> clean restore
    mgr.setPushContentMode(false);
    assert(!document.documentElement.classList.contains('push-mode-enabled'), 'push-mode-enabled should be removed');
    assert(!document.documentElement.classList.contains('push-mode-fixed-cb'), 'push-mode-fixed-cb should be removed');
    assert(document.body.style.width === '', `body width should be cleared, got ${document.body.style.width}`);
    assert(document.body.style.marginRight === '', `body marginRight should be cleared, got ${document.body.style.marginRight}`);

    mgr.destroy();
  });

  window.__testResults = results;
  window.__testsDone = true;
}

void main();

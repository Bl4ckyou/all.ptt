import { getBackendLogs, streamBackendLogs } from '../api.js';
import { el } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import type { BackendLogEvent, BackendLogSnapshot } from '../types.js';

const MAX_RENDERED_LINES = 2_000;

interface Group {
  providerId: string;
  element: HTMLElement;
  badge: HTMLElement;
  model: HTMLElement;
  command: HTMLElement;
  log: HTMLElement;
  snapshot: BackendLogSnapshot | null;
  rendered: number;
  follow: boolean;
}

interface ConsoleOptions {
  provider?: string | null;
}

function basename(path: string): string {
  return path.split(/[/\\]/).pop() ?? path;
}

export function mountConsole(options: ConsoleOptions = {}): void {
  const root = document.querySelector<HTMLElement>('#app');
  if (!root) return;

  const groups = new Map<string, Group>();
  const list = el('div', { class: 'console-list' });
  const empty = el('p', { class: 'console-empty', text: t('console-empty') });
  const count = el('span', { class: 'console-count' });
  const hint = el('p', { class: 'console-hint', text: t('console-hint') });
  document.title = `${t('console-title')} · all.ptt`;

  const copy = el(
    'button',
    { class: 'button', attrs: { type: 'button' } },
    [icon('fileText'), t('console-copy')],
  );
  copy.addEventListener('click', () => {
    const text = [...groups.values()]
      .map((group) => {
        const lines = [...group.log.children].map((line) => line.textContent ?? '');
        return [`# ${group.providerId} ${group.snapshot?.command ?? ''}`, ...lines].join('\n');
      })
      .join('\n\n');
    void navigator.clipboard?.writeText(text).then(() => {
      copy.lastChild!.textContent = t('console-copied');
      setTimeout(() => {
        copy.lastChild!.textContent = t('console-copy');
      }, 1_200);
    });
  });

  const header = el('header', { class: 'console-head' }, [
    el('h1', { class: 'console-title' }, [icon('terminal', 'icon'), t('console-title'), count]),
    hint,
    el('div', { class: 'console-actions' }, [copy]),
  ]);
  root.replaceChildren(el('div', { class: 'console-page' }, [header, empty, list]));

  const updateCount = (): void => {
    const running = [...groups.values()].filter((group) => group.snapshot?.running).length;
    count.textContent = groups.size === 0 ? '' : `${groups.size} · ${running}`;
    count.title = `${running} ${t('console-running').toLowerCase()}`;
    empty.hidden = groups.size > 0;
  };

  const ensure = (providerId: string): Group => {
    const existing = groups.get(providerId);
    if (existing) return existing;

    const badge = el('span', { class: 'console-badge' });
    const model = el('span', { class: 'console-model' });
    const command = el('code', { class: 'console-command' });
    const log = el('div', { class: 'console-log' });

    const element = el('section', { class: 'console-group', attrs: { 'data-provider': providerId } }, [
      el('header', { class: 'console-group-head' }, [
        el('span', { class: 'console-id' }, [icon('server', 'icon small'), providerId]),
        el('span', { class: 'console-backend' }),
        model,
        badge,
      ]),
      command,
      log,
    ]);

    log.addEventListener('scroll', () => {
      const group = groups.get(providerId);
      if (!group) return;
      group.follow =
        log.scrollTop + log.clientHeight >= log.scrollHeight - 12;
    });

    const group: Group = {
      providerId,
      element,
      badge,
      model,
      command,
      log,
      snapshot: null,
      rendered: 0,
      follow: true,
    };
    groups.set(providerId, group);
    list.append(element);
    updateCount();
    return group;
  };

  const applyStatus = (snapshot: BackendLogSnapshot): void => {
    const group = ensure(snapshot.providerId);
    group.snapshot = snapshot;
    group.command.textContent = `$ ${snapshot.command}`;
    group.command.title = snapshot.command;
    group.model.textContent = basename(snapshot.modelPath);
    group.model.title = snapshot.modelPath;
    const backend = group.element.querySelector<HTMLElement>('.console-backend');
    if (backend) backend.textContent = snapshot.backendId;
    group.badge.textContent = snapshot.running
      ? t('console-running')
      : snapshot.exitCode === null
        ? t('console-exited')
        : `${t('console-exited')} · ${snapshot.exitCode}`;
    group.badge.className = `console-badge ${snapshot.running ? 'is-running' : 'is-exited'}`;
    group.element.classList.toggle('is-running', snapshot.running);

    // A status snapshot carries the whole history: use it to fill the pane,
    // including lines missed while an EventSource was reconnecting.
    if (snapshot.lines.length !== group.rendered) {
      group.log.replaceChildren();
      group.rendered = 0;
      for (const line of snapshot.lines) {
        appendLine(line.providerId, line.stream, line.text, line.at);
      }
    }
    updateCount();
  };

  const appendLine = (providerId: string, stream: string, text: string, at: string): void => {
    const group = ensure(providerId);
    const failed = stream !== 'system' && /\b(error|fatal|failed|panic|abort|cannot|unable)\b/i.test(text);
    const line = el('div', {
      class: `console-line stream-${stream}${failed ? ' is-error' : ''}`,
      text,
    });
    line.title = at;
    group.log.append(line);
    group.rendered += 1;
    if (group.rendered > MAX_RENDERED_LINES) {
      group.log.firstElementChild?.remove();
      group.rendered -= 1;
    }
    if (group.follow) group.log.scrollTop = group.log.scrollHeight;
  };

  const handle = (event: BackendLogEvent): void => {
    if (event.type === 'status') {
      if (options.provider && event.snapshot.providerId !== options.provider) return;
      applyStatus(event.snapshot);
      return;
    }
    if (options.provider && event.line.providerId !== options.provider) return;
    appendLine(event.line.providerId, event.line.stream, event.line.text, event.line.at);
  };

  updateCount();

  if (typeof EventSource === 'undefined') {
    void getBackendLogs().then((snapshots) => {
      for (const snapshot of snapshots) {
        if (options.provider && snapshot.providerId !== options.provider) continue;
        applyStatus(snapshot);
      }
    });
    return;
  }

  const close = streamBackendLogs(handle);
  window.addEventListener('pagehide', close);
}

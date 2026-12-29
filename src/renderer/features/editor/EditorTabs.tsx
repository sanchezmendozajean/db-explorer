import type { CSSProperties } from 'react';
import { useMemo, useRef, useState } from 'react';
import { Codicon } from '../../components/Codicon';
import { IconButton } from '../../components/Button';
import { Dropdown } from '../../components/Dropdown';
import { showContextMenu } from '../../components/ContextMenuHost';
import type { MenuEntry } from '../../components/menu-types';
import { SEPARATOR } from '../../components/menu-types';
import { keybindingLabel } from '../../commands/service';
import { es } from '../../i18n/es';
import { commandEntry } from '../../app/menus';
import { commands } from '../../commands/service';
import { isInside } from '../../stores/files-store';
import { useWorkspaceStore } from '../../stores/workspace-store';
import { startRename } from '../files/file-actions';
import { useConnectionsStore } from '../../stores/connections-store';
import { showToast } from '../../stores/toast-store';
import { closeTabs, focusEditorWhenReady, splitEditor } from './scripts';
import type { EditorGroupIndex, EditorTab } from '../../stores/workbench-store';
import { groupOf, useWorkbenchStore } from '../../stores/workbench-store';

const TAB_ICON: Record<EditorTab['kind'], { icon: string; color: string }> = {
  script: { icon: 'file-code', color: 'var(--fg-muted)' },
  object: { icon: 'table', color: 'var(--icon-table)' },
  routine: { icon: 'symbol-method', color: 'var(--fg-muted)' },
  preferences: { icon: 'settings-gear', color: 'var(--fg-muted)' },
  diagram: { icon: 'symbol-structure', color: 'var(--icon-table)' },
};

function tabMenu(tab: EditorTab): MenuEntry[] {
  // Las opciones de cierre actúan sobre las pestañas del mismo grupo.
  const tabs = useWorkbenchStore.getState().tabs.filter((x) => groupOf(x) === groupOf(tab));
  const t = es.editor.tabs;
  const ids = (list: EditorTab[]): string[] => list.map((x) => x.id);
  const index = tabs.findIndex((x) => x.id === tab.id);
  return [
    {
      type: 'item',
      id: 'close',
      label: t.close,
      keybinding: keybindingLabel('db.closeTab'),
      run: () => void closeTabs([tab.id]),
    },
    {
      type: 'item',
      id: 'others',
      label: t.closeOthers,
      run: () => void closeTabs(ids(tabs.filter((x) => x.id !== tab.id))),
    },
    {
      type: 'item',
      id: 'right',
      label: t.closeToRight,
      run: () => void closeTabs(ids(tabs.slice(index + 1))),
    },
    {
      type: 'item',
      id: 'saved',
      label: t.closeSaved,
      run: () => void closeTabs(ids(tabs.filter((x) => !x.dirty))),
    },
    { type: 'item', id: 'all', label: t.closeAll, run: () => void closeTabs(ids(tabs)) },
    SEPARATOR,
    {
      type: 'item',
      id: 'path',
      label: t.copyPath,
      disabled: !tab.path,
      run: () =>
        void window.api.app
          .clipboardWrite({ text: tab.path ?? '' })
          .then((r) => r.ok && showToast('info', es.toasts.copied)),
    },
    {
      type: 'item',
      id: 'reveal',
      label: t.revealInFiles,
      disabled: !tab.path,
      run: () => {
        useWorkbenchStore.getState().activate(tab.id);
        void commands.execute('db.files.revealActive');
      },
    },
    {
      type: 'item',
      id: 'rename',
      label: t.rename,
      disabled: !tab.path || !isInsideWorkspace(tab.path),
      // Se muestra el archivo en la vista Archivos con el campo de nombre (como F2 en el árbol).
      run: async () => {
        useWorkbenchStore.getState().activate(tab.id);
        await commands.execute('db.files.revealActive');
        startRename(tab.path);
      },
    },
    SEPARATOR,
    {
      type: 'item',
      id: 'split',
      label: groupOf(tab) === 0 ? t.splitRight : t.moveLeft,
      run: () => void splitEditor(tab.id),
    },
  ];
}

function isInsideWorkspace(path: string): boolean {
  return isInside(useWorkspaceStore.getState().path, path);
}

export function EditorTabs({ group }: { group: EditorGroupIndex }): React.JSX.Element {
  const allTabs = useWorkbenchStore((s) => s.tabs);
  const tabs = useMemo(() => allTabs.filter((t) => groupOf(t) === group), [allTabs, group]);
  // La pestaña seleccionada de cada grupo; solo la del grupo enfocado lleva el acento de "activa".
  const activeId = useWorkbenchStore((s) => s.groupActive[group]);
  const focused = useWorkbenchStore((s) => groupOf(s.tabs.find((t) => t.id === s.activeId)) === group);
  const { activate, pin, move, moveToGroup, mergeGroups } = useWorkbenchStore.getState();
  const connections = useConnectionsStore((s) => s.connections);
  const close = (id: string): void => void closeTabs([id]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  return (
    <div className="editor-tabs">
      <div
        ref={scrollRef}
        className="editor-tabs-scroll"
        role="tablist"
        aria-label={es.editor.tabs.showOpenTabs}
        onWheel={(e) => {
          if (scrollRef.current && e.deltaY !== 0) scrollRef.current.scrollLeft += e.deltaY;
        }}
        // Doble clic en la zona vacía de la barra: script nuevo (como VS Code).
        onDoubleClick={(e) => e.target === e.currentTarget && void commands.execute('db.newScript')}
        // Soltar una pestaña en la zona vacía la deja al final de este grupo.
        onDragOver={(e) => {
          if (e.target === e.currentTarget && e.dataTransfer.types.includes('application/x-db-tab')) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          const id = e.dataTransfer.getData('application/x-db-tab');
          if (e.target === e.currentTarget && id) moveToGroup(id, group);
        }}
        data-testid="editor-tabs-bar"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          // Posición en la lista completa (las pestañas de ambos grupos comparten el orden).
          const globalIndex = allTabs.indexOf(tab);
          const conn = connections.find((c) => c.id === tab.connectionId);
          const env = conn ? (conn.color ?? `var(--env-${conn.environment})`) : undefined;
          // Los archivos de texto que no son SQL usan el ícono de archivo genérico.
          const icon =
            tab.kind === 'script' && tab.path && !/\.sql$/i.test(tab.path)
              ? { icon: 'file', color: 'var(--fg-muted)' }
              : TAB_ICON[tab.kind];
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              title={tab.tooltip}
              data-testid="editor-tab"
              draggable
              className={[
                'editor-tab',
                active ? 'is-active' : '',
                active && !focused ? 'is-unfocused' : '',
                tab.preview ? 'is-preview' : '',
                tab.dirty ? 'is-dirty' : '',
                dragOver === tab.id ? 'is-drop-target' : '',
                env ? 'has-env' : '',
              ].join(' ')}
              style={env ? ({ '--tab-env': env } as CSSProperties) : undefined}
              onMouseDown={(e) => {
                if (e.button === 0) activate(tab.id);
                if (e.button === 1) e.preventDefault();
              }}
              // Al hacer clic en la pestaña de un script, el foco pasa a su editor.
              onClick={() => tab.kind === 'script' && focusEditorWhenReady(tab.id)}
              onAuxClick={(e) => e.button === 1 && close(tab.id)}
              onDoubleClick={() => pin(tab.id)}
              onContextMenu={(e) => showContextMenu(e, tabMenu(tab))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') activate(tab.id);
              }}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/x-db-tab', tab.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-db-tab')) {
                  e.preventDefault();
                  setDragOver(tab.id);
                }
              }}
              onDragLeave={() => setDragOver((d) => (d === tab.id ? null : d))}
              onDrop={(e) => {
                const id = e.dataTransfer.getData('application/x-db-tab');
                setDragOver(null);
                if (id) move(id, globalIndex, group);
              }}
            >
              <Codicon name={icon.icon} color={icon.color} size={16} />
              <span className="editor-tab-label">{tab.title}</span>
              <button
                type="button"
                className="editor-tab-close"
                tabIndex={-1}
                aria-label={es.editor.tabs.close}
                title={tab.dirty ? es.editor.tabs.unsaved : es.editor.tabs.close}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  close(tab.id);
                }}
              >
                <Codicon name="close" className="icon-close" />
                <Codicon name="circle-filled" size={10} className="icon-dirty" />
              </button>
            </div>
          );
        })}
        <IconButton
          icon="add"
          className="editor-tabs-new"
          label={`${es.editor.tabs.newScript} (${keybindingLabel('db.newScript')})`}
          onClick={() => void commands.execute('db.newScript')}
        />
      </div>
      <div className="editor-tabs-actions">
        {group === 0 ? (
          <IconButton
            icon="split-horizontal"
            label={es.editor.tabs.splitEditor}
            onClick={() => void splitEditor()}
          />
        ) : (
          <IconButton icon="arrow-left" label={es.editor.tabs.mergeEditors} onClick={() => mergeGroups()} />
        )}
        <Dropdown
          className="icon-btn"
          chevron={false}
          title={es.editor.tabs.showOpenTabs}
          entries={() => [
            commandEntry('db.newScript', es.editor.tabs.newScript),
            ...(tabs.length > 0 ? [SEPARATOR] : []),
            ...tabs.map((t) => ({
              type: 'item' as const,
              id: t.id,
              label: t.title,
              checked: t.id === activeId,
              run: () => activate(t.id),
            })),
          ]}
        >
          <Codicon name="ellipsis" />
        </Dropdown>
      </div>
    </div>
  );
}

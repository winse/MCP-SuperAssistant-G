import type React from 'react';
import { useMemo, useState } from 'react';
import { useI18n } from '@extension/shared';
import { Icon } from '../ui';
import { cn } from '@src/lib/utils';
import type { WebCodexProject } from './webcodexProjects';

interface ProjectsProps {
  projects: WebCodexProject[];
  isLoading: boolean;
  error: string | null;
  hasWebCodexTool: boolean;
  isConnected: boolean;
  onRefresh: () => void;
  onInsertProject?: (project: WebCodexProject) => void;
}

const Projects: React.FC<ProjectsProps> = ({
  projects,
  isLoading,
  error,
  hasWebCodexTool,
  isConnected,
  onRefresh,
  onInsertProject,
}) => {
  const { t } = useI18n();
  const [searchTerm, setSearchTerm] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [insertedId, setInsertedId] = useState<string | null>(null);

  const filteredProjects = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return projects;
    return projects.filter(project =>
      [project.name, project.id, project.path, project.branch, project.device, project.description]
        .filter(Boolean)
        .some(field => field!.toLowerCase().includes(term)),
    );
  }, [projects, searchTerm]);

  const handleCopy = async (project: WebCodexProject) => {
    const value = project.id || project.name;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      setCopiedId(project.id);
      window.setTimeout(() => {
        setCopiedId(prev => (prev === project.id ? null : prev));
      }, 1500);
    } catch {
      // Ignore clipboard write errors in restricted contexts
    }
  };

  const handleInsert = (project: WebCodexProject) => {
    if (!onInsertProject) return;
    onInsertProject(project);
    setInsertedId(project.id);
    window.setTimeout(() => {
      setInsertedId(prev => (prev === project.id ? null : prev));
    }, 1500);
  };

  return (
    <div>
      {/* Sticky toolbar: search + refresh + count summary */}
      <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 pt-1 pb-2 space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Icon
              name="search"
              size="sm"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500"
            />
            <input
              type="text"
              placeholder={t('projects.searchPlaceholder')}
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full h-8 pl-8 pr-2 text-sm rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <button
            onClick={onRefresh}
            disabled={isLoading || !isConnected || !hasWebCodexTool}
            aria-label={t('projects.refreshTooltip')}
            title={t('projects.refreshTooltip')}
            className="h-8 w-8 flex items-center justify-center rounded-md text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors duration-150 disabled:opacity-50">
            <Icon name="refresh" size="sm" className={cn(isLoading ? 'animate-spin' : '')} />
          </button>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <span>
            {searchTerm.trim()
              ? t('projects.filteredSummary', { shown: filteredProjects.length, total: projects.length })
              : t('projects.totalSummary', { total: projects.length })}
          </span>
          <span className="text-[11px] text-slate-400 dark:text-slate-500">WebCodex</span>
        </div>
      </div>

      {/* Loading state */}
      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-8 text-slate-500 dark:text-slate-400">
          <Icon name="refresh" className="w-5 h-5 animate-spin" />
          <span className="text-sm">{t('projects.loading')}</span>
        </div>
      )}

      {/* Error state */}
      {!isLoading && error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300 space-y-2">
          <div className="flex items-start gap-2">
            <Icon name="alert-triangle" size="sm" className="shrink-0 mt-0.5 text-red-500 dark:text-red-400" />
            <div className="min-w-0 flex-1 break-words">{error}</div>
          </div>
          <button
            onClick={onRefresh}
            className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline">
            {t('projects.retry')}
          </button>
        </div>
      )}

      {/* Empty / disconnected / unavailable states */}
      {!isLoading && !error && filteredProjects.length === 0 && (
        <div className="text-center py-8 text-slate-500 dark:text-slate-400">
          {!isConnected ? (
            <>
              <Icon name="server" className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
              <p className="text-sm">{t('projects.notConnected')}</p>
              <p className="text-xs mt-1">{t('projects.notConnectedHint')}</p>
            </>
          ) : !hasWebCodexTool ? (
            <>
              <Icon name="folder" className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
              <p className="text-sm">{t('projects.noWebCodex')}</p>
              <p className="text-xs mt-1">{t('projects.noWebCodexHint')}</p>
            </>
          ) : searchTerm.trim() ? (
            <>
              <Icon name="search" className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
              <p className="text-sm">{t('projects.noMatch')}</p>
              <p className="text-xs mt-1">{t('tools.tryDifferentSearch')}</p>
            </>
          ) : (
            <>
              <Icon name="folder" className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
              <p className="text-sm">{t('projects.empty')}</p>
              <p className="text-xs mt-1">
                <button
                  onClick={onRefresh}
                  className="text-indigo-600 dark:text-indigo-400 hover:underline">
                  {t('projects.refreshAction')}
                </button>
              </p>
            </>
          )}
        </div>
      )}

      {/* Project list */}
      {!isLoading && !error && filteredProjects.length > 0 && (
        <div className="space-y-2">
          {filteredProjects.map(project => {
            const isCopied = copiedId === project.id;
            const isInserted = insertedId === project.id;
            const showIdBadge = Boolean(project.id && project.id !== project.name);

            return (
              <div
                key={`${project.id}::${project.path || ''}`}
                className="group border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors duration-150 p-2.5">
                <div className="flex items-start gap-2">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                    <Icon name="folder" size="sm" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        title={project.name}
                        className="truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                        {project.name}
                      </span>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopy(project)}
                          title={isCopied ? t('projects.copied') : t('projects.copyTooltip')}
                          aria-label={isCopied ? t('projects.copied') : t('projects.copyTooltip')}
                          className="h-6 w-6 flex items-center justify-center rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:text-slate-500 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors">
                          <Icon
                            name={isCopied ? 'check' : 'copy'}
                            size="xs"
                            className={isCopied ? 'text-emerald-600 dark:text-emerald-400' : ''}
                          />
                        </button>
                        {onInsertProject && (
                          <button
                            type="button"
                            onClick={() => handleInsert(project)}
                            title={isInserted ? t('projects.inserted') : t('projects.insertTooltip')}
                            aria-label={isInserted ? t('projects.inserted') : t('projects.insertTooltip')}
                            className="h-6 px-1.5 flex items-center gap-0.5 rounded text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors">
                            <Icon
                              name={isInserted ? 'check' : 'arrow-up-right'}
                              size="xs"
                              className={isInserted ? 'text-emerald-600 dark:text-emerald-400' : ''}
                            />
                            <span>{isInserted ? t('projects.inserted') : t('projects.insert')}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {showIdBadge && (
                      <div
                        title={project.id}
                        className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {project.id}
                      </div>
                    )}

                    {project.path && (
                      <div
                        title={project.path}
                        className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {project.path}
                      </div>
                    )}

                    {(project.branch || project.device || project.status || project.lastUsed) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                        {project.branch && (
                          <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-slate-600 dark:text-slate-300">
                            {project.branch}
                          </span>
                        )}
                        {project.device && (
                          <span className="inline-flex items-center rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">
                            {project.device}
                          </span>
                        )}
                        {project.status && (
                          <span className="inline-flex items-center rounded bg-indigo-50 dark:bg-indigo-950/40 px-1.5 py-0.5 text-indigo-600 dark:text-indigo-300">
                            {project.status}
                          </span>
                        )}
                        {project.lastUsed && (
                          <span className="truncate text-slate-400 dark:text-slate-500">
                            {project.lastUsed}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default Projects;

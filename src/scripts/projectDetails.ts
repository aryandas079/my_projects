import { fetchRepoLatestRelease, getProjectWebsiteUrl, getVisibleTopics, type GitHubProject } from './githubProjects';

export function countLabel(count: number | null, label: string) {
  return (count?.toLocaleString() ?? '—') + ' ' + label + (count === 1 ? '' : 's');
}

function formatDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function renderProjectDetails(panel: HTMLElement, project: GitHubProject, modal = false) {
  const meta = document.createElement('p');
  const updated = formatDate(project.updatedAt);
  meta.textContent = [project.language, project.license, updated && 'Updated ' + updated]
    .filter(Boolean).join(' · ');

  const intro = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = project.name.replaceAll('_', ' ');
  const description = document.createElement('p');
  description.textContent = project.description;
  intro.append(title, description);

  const stats = document.createElement('div');
  stats.className = 'project-stats';
  const links = document.createElement('div');
  links.className = 'project-actions';
  const addLink = (row: HTMLElement, label: string, href: string, external = true) => {
    const link = document.createElement('a');
    link.textContent = label;
    link.href = href;
    if (external) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    link.addEventListener('click', event => event.stopPropagation());
    row.append(link);
    return link;
  };
  addLink(stats, countLabel(project.stars, 'star'), project.url + '/stargazers');
  const watchersValEl = addLink(stats, countLabel(project.watchers, 'watcher'), project.url + '/watchers');
  addLink(stats, countLabel(project.forks, 'fork'), project.url + '/forks');
  addLink(stats, countLabel(project.openIssues, 'issue'), project.url + '/issues');
  addLink(links, 'Open project', getProjectWebsiteUrl(project), false);
  addLink(links, 'GitHub', project.url);
  const website = project.homepage ? addLink(links, 'Website', project.homepage) : null;
  void fetchRepoLatestRelease(project).then(release => {
    if (!release || !panel.contains(links)) return;
    const download = addLink(links, 'Download', release.htmlUrl);
    download.title = 'Latest release · ' + release.tagName;
    if (website) website.before(download);
  });
  if (modal) {
    title.id = 'repo-modal-title';
    const topics = getVisibleTopics(project.topics);
    if (topics.length) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Topics (' + topics.length + ')';
      details.append(summary, topics.join(' · '));
      intro.append(details);
    }
  }
  panel.replaceChildren(meta, intro, stats, links);
  return watchersValEl;
}

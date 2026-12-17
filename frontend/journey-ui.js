(function () {
  const sections = [
    { id: 'resume-vault', title: 'Resume Vault', type: 'resume-analysis' },
    { id: 'ai-insights', title: 'AI Insights', type: 'career-plan' },
    { id: 'my-roadmaps', title: 'My Roadmaps', type: 'learning-roadmap' },
    { id: 'career-plans', title: 'Career Plans', type: 'career-plan' }
  ];
  let loadToken = 0;
  const progress = () => globalThis.journeyProgress || null;

  // Sync problems must never stop saved history from loading.
  const none = { conflicts: [], hidden: new Set() };
  async function synced() {
    try { return await progress().sync(); } catch (error) { console.warn('Could not sync roadmap progress.', error); return none; }
  }

  const isCurrent = (root, token) =>
    token === loadToken && location.hash === '#journey' &&
    document.querySelector('#journey-content') === root;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function sectionId(type) {
    if (type === 'career-plan') return 'career-plans';
    return sections.find((section) => section.type === type).id;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Date unavailable' : date.toLocaleString();
  }

  function appendValue(container, value, depth = 0) {
    if (depth > 8) {
      container.append(node('p', '', '[Nested content omitted]'));
      return;
    }
    if (value === null || typeof value !== 'object') {
      container.append(node('p', '', value == null ? '' : String(value)));
      return;
    }
    if (Array.isArray(value)) {
      const list = node('ul');
      value.forEach((item) => {
        const entry = node('li');
        appendValue(entry, item, depth + 1);
        list.append(entry);
      });
      container.append(list);
      return;
    }
    const list = node('dl');
    Object.entries(value).forEach(([key, item]) => {
      list.append(node('dt', '', key));
      const entry = node('dd');
      appendValue(entry, item, depth + 1);
      list.append(entry);
    });
    container.append(list);
  }

  function addDetails(container, title, value) {
    container.append(node('h4', '', title));
    appendValue(container, value);
  }

  async function updateRoadmapMilestone(root, record, milestoneId, completed, checkbox, token) {
    const status = root.querySelector('#my-roadmaps').querySelector('.journey-section-status');
    const previousValue = !completed;
    checkbox.disabled = true;
    status.textContent = 'Saving milestone progress…';
    status.setAttribute('role', 'status');
    try {
      const updated = progress()
        ? await progress().set(record.id, milestoneId, completed)
        : await JourneyStore.updateRoadmapMilestone(record.id, milestoneId, completed);
      if (!isCurrent(root, token)) return;
      if (!updated) {
        checkbox.checked = previousValue;
        status.textContent = 'This saved roadmap could not be found. Refresh the list to check again.';
        status.setAttribute('role', 'alert');
        return;
      }
      record.milestoneProgress = updated.milestoneProgress;
      status.textContent = 'Milestone progress saved.';
    } catch (error) {
      if (!isCurrent(root, token)) return;
      checkbox.checked = previousValue;
      status.textContent = 'Could not save milestone progress. Please try again.';
      status.setAttribute('role', 'alert');
    } finally {
      if (isCurrent(root, token)) checkbox.disabled = false;
    }
  }

  function addRoadmapMilestones(container, root, record, token, pending) {
    container.append(node('h4', '', 'Milestone progress'));
    const stages = record.roadmap && Array.isArray(record.roadmap.stages) ? record.roadmap.stages : [];
    let milestoneCount = 0;
    stages.forEach((stage, stageIndex) => {
      if (!stage || !Array.isArray(stage.milestones)) return;
      if (typeof stage.name === 'string' && stage.name) {
        container.append(node('h5', 'journey-milestone-stage', stage.name));
      }
      stage.milestones.forEach((milestone, milestoneIndex) => {
        const milestoneId = `${stageIndex}-${milestoneIndex}`;
        const label = node('label', 'journey-milestone');
        const checkbox = node('input');
        checkbox.type = 'checkbox';
        checkbox.checked = !pending.has(milestoneId) && Boolean(record.milestoneProgress && record.milestoneProgress[milestoneId]);
        checkbox.addEventListener('change', () => {
          updateRoadmapMilestone(root, record, milestoneId, checkbox.checked, checkbox, token);
        });
        label.append(checkbox);
        label.append(node('span', '', typeof milestone === 'string' ? milestone : String(milestone ?? '')));
        container.append(label);
        milestoneCount += 1;
      });
    });
    if (!milestoneCount) container.append(node('p', 'mu', 'No milestones are available for this roadmap.'));
  }

  function renderDetails(container, record, onBack, root, token, pending) {
    container.replaceChildren();
    container.append(node('h3', '', record.title || 'Saved record'));
    container.append(node('p', 'mu', `Created ${formatDate(record.createdAt)}`));
    if (record.type === 'resume-analysis') {
      addDetails(container, 'AI feedback', record.feedback);
    } else if (record.type === 'career-plan') {
      addDetails(container, 'Profile', record.profile);
      addDetails(container, 'AI result', record.result);
    } else if (record.type === 'learning-roadmap') {
      addDetails(container, 'Request', record.request);
      addDetails(container, 'Roadmap', record.roadmap);
      addRoadmapMilestones(container, root, record, token, pending);
    }
    const back = node('button', 'btn o sm', 'Back to list');
    back.type = 'button';
    back.addEventListener('click', onBack);
    container.append(back);
    container.hidden = false;
  }

  function renderRecordList(root, type, records, token) {
    const section = root.querySelector(`#${sectionId(type)}`);
    const list = section.querySelector('.journey-record-list');
    const detail = section.querySelector('.journey-record-detail');
    const status = section.querySelector('.journey-section-status');
    list.replaceChildren();
    detail.replaceChildren();
    detail.hidden = true;
    if (!records.length) {
      status.textContent = 'No saved records yet.';
      status.setAttribute('role', 'status');
      return;
    }
    status.textContent = `${records.length} saved record${records.length === 1 ? '' : 's'}.`;
    status.setAttribute('role', 'status');
    records.forEach((record) => {
      const item = node('article', 'journey-record');
      const title = record.type === 'resume-analysis'
        ? (record.sourceLabel || 'Resume analysis')
        : (record.title || 'Saved record');
      item.append(node('h3', '', title));
      item.append(node('p', 'mu', `Created ${formatDate(record.createdAt)}`));
      if (record.type === 'resume-analysis' && record.sourceLabel) {
        item.append(node('p', '', `Source: ${record.sourceLabel}`));
      }

      const actions = node('div', 'journey-record-actions');
      const open = node('button', 'btn o sm', 'Open');
      open.type = 'button';
      open.addEventListener('click', () => openRecord(root, detail, record.id, token));
      actions.append(open);
      const remove = node('button', 'lk', 'Delete');
      remove.type = 'button';
      remove.addEventListener('click', () => deleteRecord(root, type, record, token));
      actions.append(remove);
      item.append(actions);
      list.append(item);
    });
  }

  async function openRecord(root, detail, id, token) {
    const status = detail.parentElement.querySelector('.journey-section-status');
    status.textContent = 'Loading saved record…';
    status.setAttribute('role', 'status');
    try {
      const { conflicts } = progress() ? await synced() : none;
      const record = await JourneyStore.getRecord(id);
      if (!isCurrent(root, token)) return;
      if (!record) {
        status.textContent = 'This saved record could not be found. Refresh the list to check again.';
        status.setAttribute('role', 'alert');
        return;
      }
      renderDetails(detail, record, () => {
        detail.hidden = true;
        status.textContent = 'Record details closed.';
      }, root, token, new Set(conflicts.filter((c) => c.id === id).map((c) => c.key)));
      status.textContent = '';
    } catch (error) {
      if (!isCurrent(root, token)) return;
      status.textContent = 'Could not open this saved record. Please try again.';
      status.setAttribute('role', 'alert');
    }
  }

  async function deleteRecord(root, type, record, token) {
    const label = record.sourceLabel || record.title || 'this saved record';
    if (typeof confirm !== 'function' ||
        !confirm(`Delete "${label}"? This cannot be undone.`)) return;
    const section = root.querySelector(`#${sectionId(type)}`);
    const status = section.querySelector('.journey-section-status');
    status.textContent = 'Deleting saved record…';
    status.setAttribute('role', 'status');
    try {
      const deleted = await JourneyStore.deleteRecord(record.id);
      if (!isCurrent(root, token)) return;
      await loadSection(root, type, token, status);
      if (!deleted && isCurrent(root, token)) {
        status.textContent = 'This saved record was not found. The list has been refreshed.';
        status.setAttribute('role', 'alert');
      }
    } catch (error) {
      if (!isCurrent(root, token)) return;
      status.textContent = 'Could not delete this saved record. Please try again.';
      status.setAttribute('role', 'alert');
    }
  }

  async function loadSection(root, type, token, status) {
    try {
      const { conflicts, hidden } = progress() ? await synced() : none;
      const records = (await JourneyStore.listRecords({ type })).filter((record) => !hidden.has(record.id));
      if (!isCurrent(root, token)) return;
      renderRecordList(root, type, records, token);
      if (type === 'learning-roadmap' && conflicts.length) {
        root.querySelector(`#${sectionId(type)}`).querySelector('.journey-record-list').prepend(
          JourneyProgress.notice(conflicts, async (value) => {
            await progress().resolve(conflicts, value);
            await loadSection(root, type, token, status);
          }));
      }
      if (type === 'career-plan') renderInsights(root, records, token);
    } catch (error) {
      if (!isCurrent(root, token)) return;
      status.textContent = 'Could not load saved history. Please try again.';
      status.setAttribute('role', 'alert');
      if (type === 'career-plan') {
        const insightStatus = root.querySelector('#ai-insights').querySelector('.journey-section-status');
        insightStatus.textContent = 'Could not load career-plan insights. Please try again.';
        insightStatus.setAttribute('role', 'alert');
      }
    }
  }

  function renderInsights(root, records, token) {
    const section = root.querySelector('#ai-insights');
    const list = section.querySelector('.journey-record-list');
    list.replaceChildren();
    const status = section.querySelector('.journey-section-status');
    if (!records.length) {
      status.textContent = 'No career-plan insights yet.';
      status.setAttribute('role', 'status');
      return;
    }
    status.textContent = `${records.length} insight${records.length === 1 ? '' : 's'} from saved career plans.`;
    status.setAttribute('role', 'status');
    records.forEach((record) => {
      const card = node('article', 'journey-record');
      card.append(node('h3', '', record.title || 'Career plan insight'));
      card.append(node('p', 'mu', `Created ${formatDate(record.createdAt)}`));
      const missing = record.result && record.result.skillGap && record.result.skillGap.missingSkills;
      const skills = Array.isArray(missing)
        ? missing.map((item) => item && item.skill).filter((skill) => typeof skill === 'string').join(', ')
        : '';
      card.append(node('p', '', skills ? `Skills to develop: ${skills}` : 'No missing skills were listed in this career plan.'));
      const view = node('button', 'btn o sm', 'View Career Plan');
      view.type = 'button';
      view.addEventListener('click', () => {
        const careerSection = root.querySelector('#career-plans');
        openRecord(root, careerSection.querySelector('.journey-record-detail'), record.id, token);
      });
      card.append(view);
      list.append(card);
    });
  }

  function sectionMarkup(section) {
    return `<section class="journey-card" id="${section.id}" aria-labelledby="${section.id}-title">
<h2 id="${section.id}-title">${section.title}</h2>
<p class="journey-section-status journey-status" role="status">Loading saved history…</p>
<div class="journey-record-list"></div>
<div class="journey-record-detail" hidden></div>
</section>`;
  }

  R.journey = () => sec('s', `<p class="ey">Your history</p><h1>My Journey</h1>
<p class="lead">Review your saved resume feedback, career insights, roadmaps and plans.</p>`) +
    sec('', `<div id="journey-content" class="journey-grid">${sections.map(sectionMarkup).join('')}</div>`);

  PS.journey = () => {
    const root = document.querySelector('#journey-content');
    const token = ++loadToken;
    if (!root) return;
    if (typeof JourneyStore === 'undefined' || typeof JourneyStore.listRecords !== 'function') {
      root.querySelectorAll('.journey-section-status').forEach((status) => {
        status.textContent = 'Journey storage is unavailable.';
        status.setAttribute('role', 'alert');
      });
      return;
    }
    ['resume-analysis', 'career-plan', 'learning-roadmap'].forEach((type) => {
      const status = root.querySelector(`#${sectionId(type)}`).querySelector('.journey-section-status');
      loadSection(root, type, token, status);
    });
  };

  addEventListener('hashchange', () => {
    if (location.hash !== '#journey') loadToken += 1;
  });
  if (location.hash === '#journey') go();
})();

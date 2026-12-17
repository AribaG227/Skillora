(function () {
  const sections = [
    {
      id: 'resume-vault',
      title: 'Resume Vault',
      description: 'A home for your previous successful AI resume analyses.'
    },
    {
      id: 'ai-insights',
      title: 'AI Insights',
      description: 'A home for insights and feedback from your AI Career Assistant.'
    },
    {
      id: 'my-roadmaps',
      title: 'My Roadmaps',
      description: 'A home for your saved AI-generated learning roadmaps.'
    },
    {
      id: 'career-plans',
      title: 'Career Plans',
      description: 'A home for your saved career plans and profile details.'
    }
  ];

  R.journey = () => sec('s', `<p class="ey">Your history</p><h1>My Journey</h1>
<p class="lead">Keep your resume feedback, career insights, roadmaps and plans together.</p>`) +
    sec('', `<p id="journey-load-status" class="journey-status" role="status">Loading your Journey history…</p>
<div class="journey-grid">${sections.map((section) => `<section class="journey-card" aria-labelledby="${section.id}-title">
<h2 id="${section.id}-title">${section.title}</h2><p class="mu">${section.description}</p>
<p id="${section.id}-status" class="journey-status" role="status">Loading…</p>
</section>`).join('')}</div>`);

  PS.journey = async () => {
    const status = document.querySelector('#journey-load-status');
    const sectionStatuses = sections.map((section) => document.querySelector(`#${section.id}-status`));
    const showError = () => {
      if (status) {
        status.textContent = 'Journey history could not be loaded. Please try again later.';
        status.setAttribute('role', 'alert');
      }
      sectionStatuses.forEach((element) => {
        if (element) {
          element.textContent = 'Unable to load saved history.';
          element.setAttribute('role', 'alert');
        }
      });
    };

    try {
      if (typeof JourneyStore === 'undefined' || typeof JourneyStore.listRecords !== 'function') {
        throw new Error('Journey storage is unavailable.');
      }
      const records = await JourneyStore.listRecords();
      if (!Array.isArray(records)) throw new Error('Journey storage returned invalid data.');

      if (status) {
        status.textContent = records.length
          ? 'Journey history is available. Record browsing will be added in a later phase.'
          : 'No Journey records have been saved yet.';
      }
      sectionStatuses.forEach((element) => {
        if (element) element.textContent = 'Saved records will appear here.';
      });
    } catch (error) {
      showError();
    }
  };

  if (location.hash === '#journey') go();
})();

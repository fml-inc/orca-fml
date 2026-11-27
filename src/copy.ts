// Text the panel shows that is still being worded. Kept here so it can be rewritten in one place.
export {}

/** The screen when FML returned no sessions for the repository. */
export const emptyList = {
  title: 'No sessions',
  description: (repo: string) =>
    `No sessions for ${repo} in the last 7 days. ` +
    'In this workspace’s terminal, run fml status to see the org in use or fml org <slug> to change the saved org.'
}

/** The screen when Teammates hides every row. The worker asks for the latest 20 sessions. */
export const teammatesEmpty = {
  title: 'No teammate sessions',
  description: 'The latest sessions (up to 20) are all yours. Select Everyone to see them.'
}

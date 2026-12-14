`inf:working-copy:prepare` and `inf:working-copy:move-in` take an optional `githubLogin` on a project: the GitHub CLI account the project names.
A computer that lists this change keeps it beside its GitHub CLI sign-in, so its git and its crewmates act as that account for the project.
A home sends it only to a computer that lists this change.
A computer without the change never receives the field, and acts as GitHub CLI's active account there, as before.

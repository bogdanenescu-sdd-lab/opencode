---
kinds: [pipeline]
paths: [".gitlab-ci.yml", "ci/**"]
on_request: true
---
CI/CD pipelines are written by the DevOps role for GitLab CI/CD. The `cipipeline` gate checks the points marked (gate).
1. One entry file, `.gitlab-ci.yml`, that declares `stages` in order and includes the job files under `ci/`. Stages:
   build, test, security, package, deploy. At least build and test exist. (gate)
2. The pipeline runs the same checks as the harness, by the same commands (the project's make targets or the gate
   commands of its profile). A check that exists only in the pipeline, or only locally, is a defect.
3. Every image and service is pinned to a version, better to a digest; never `latest`. (gate) Tool versions inside
   jobs are pinned too.
4. No secret, token, password or key in any file. Secrets are masked and protected CI/CD variables; jobs use
   `$CI_JOB_TOKEN` and short-lived credentials before long-lived ones. (gate)
5. Test and security jobs fail the pipeline: no `allow_failure` on them. (gate) Test jobs publish their reports
   (`artifacts:reports:junit`), security jobs their findings.
6. A deploy job names its `environment`, (gate) deploys only from protected branches or tags, and is manual for
   production (`when: manual`; gate). Every deployment can be rolled back by re-running the job of an earlier pipeline.
7. Use `rules:` to say when a job runs (not `only`/`except`); set `interruptible: true` on jobs that can be
   cancelled and a `timeout` on every long one.
8. Cache what is downloaded, keyed on the lock file; pass built files as artifacts with `expire_in`; a later stage
   never rebuilds what an earlier one built.
9. Includes come from this repository or from a project pinned to a `ref`; never from a remote URL. (gate) Never pipe
   a download into a shell. (gate)
10. Build once, promote the same artifact through the environments; configuration differs per environment, the
    artifact does not.

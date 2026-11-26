---
name: feedback-testing
description: Run the integration suite before pushing
metadata:
  type: feedback
---

Run `make integration` before every push.
**Why:** CI is slow and the user hates red builds.

- Runs integration tests before every push

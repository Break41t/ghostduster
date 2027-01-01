# Ghost Duster repository

ghostduster.com. `README.md` is the map of how it is built; read it before changing anything.

## Know before changing

- Treat merging to `main` as going live. There is no CI check here: click through booking, account and admin by hand.
- Data is in the `ghostduster` schema of the shared Vibe Velo Supabase project. SQL in `supabase/` is run by hand,
  in numbered order. Sign-in accounts are shared with Vibe Velo.
- Prices and booking rules are enforced by the database: change `config.js` and the SQL together.
- This repo is public. Never commit a secret or service-role key.

## Before you build or deploy: no surprise regressions

1. **Check what is there now.** Pull the latest `main` and read the code you are about to change, plus everything that
   calls it or shares its data.
2. **Check what is in motion.** Look at open pull requests and unmerged branches that touch the same files or tables.
   Don't redo or overwrite another chat's work. If two changes collide, say so before building.
3. **Say what could break** before you write the change, in plain words.
4. **Stay backward compatible.** Never reset or reshape saved data in place. Add database things first and remove them
   later. Old links, QR codes, calendar feeds and Home Screen icons must keep working.
5. **Test before merging:** the change itself and the main things people already do here, at phone width.
6. **Never push straight to `main`.** Branch, open a pull request, and say how to roll it back.
7. **Check the live site after it deploys.** If something broke, roll back first, then fix.

The full playbook is `docs/deploy-safety.md` in `Break41t/Break41t.github.io`.

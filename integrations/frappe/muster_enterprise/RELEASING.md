# Releasing

Sites install this app from the branch `deploy/frappe-enterprise-v16` (see [README](README.md)). The desktop and mobile apps call methods in `muster_enterprise/api.py`, so that branch must always hold a commit that defines every method the current Muster Agent release calls.

## With each Muster Agent release

1. Pick the muster_enterprise commit the release pairs with. It is the `commit` in [`integrations/frappe/muster_enterprise.pin.json`](https://github.com/musterhq/muster-code/blob/main/integrations/frappe/muster_enterprise.pin.json) in muster-code at the release tag. The muster-code test `enterprise-backend-pin.test.ts` has already checked that this commit defines every method the desktop calls.
2. Check that CI is green on that commit here.
3. Move the deploy branch forward to it. It must be a fast-forward; never force-push this branch, because sites pull it.

   ```sh
   commit=<pinned commit>
   git fetch origin
   git merge-base --is-ancestor origin/deploy/frappe-enterprise-v16 "$commit"   # must succeed
   git push origin "$commit:refs/heads/deploy/frappe-enterprise-v16"
   ```

4. Tag it with the Agent version, as for `v0.3.22`: `git tag v<agent version> "$commit" && git push origin v<agent version>`.
5. Update the version named in the README install section if it changed, and tell site operators to run `bench update` or the upgrade steps in the README. Sites still on an older commit answer "method not found" for methods added since.

## When the desktop needs a new method

Merge it here first, then refresh the copy in muster-code (`integrations/frappe/muster_enterprise`, command in the pin file) in the same muster-code PR that starts calling it.

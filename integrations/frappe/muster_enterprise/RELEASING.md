# Releasing

Sites install this app from the branch `deploy/frappe-enterprise-v16`, or `deploy/frappe-enterprise-v15` on a Frappe v15 bench (see [README](README.md)). Both branches always hold the same commit, because one codebase supports both versions ([COMPAT.md](COMPAT.md)). The desktop and mobile apps call methods in `muster_enterprise/api.py`, so that branch must always hold a commit that defines every method the current Muster Agent release calls.

## With each Muster Agent release

1. Pick the muster_enterprise commit the release pairs with. It is the `commit` in [`integrations/frappe/muster_enterprise.pin.json`](https://github.com/musterhq/muster-code/blob/main/integrations/frappe/muster_enterprise.pin.json) in muster-code at the release tag. The muster-code test `enterprise-backend-pin.test.ts` has already checked that this commit defines every method the desktop calls.
2. Check that CI is green on that commit here.
3. Move both deploy branches forward to it. Each must be a fast-forward; never force-push them, because sites pull them.

   ```sh
   commit=<pinned commit>
   git fetch origin
   for branch in deploy/frappe-enterprise-v16 deploy/frappe-enterprise-v15; do
     if git rev-parse -q --verify "origin/$branch" >/dev/null; then   # the v15 branch starts at the first release that has it
       git merge-base --is-ancestor "origin/$branch" "$commit" || { echo "$branch is not an ancestor of $commit"; break; }
     fi
     git push origin "$commit:refs/heads/$branch"
   done
   ```

4. Tag it with the Agent version, as for `v0.3.22`: `git tag v<agent version> "$commit" && git push origin v<agent version>`.
5. Update the version named in the README install section if it changed, and tell site operators to run `bench update` or the upgrade steps in the README. Sites still on an older commit answer "method not found" for methods added since.

## When the desktop needs a new method

Merge it here first, then refresh the copy in muster-code (`integrations/frappe/muster_enterprise`, command in the pin file) in the same muster-code PR that starts calling it.

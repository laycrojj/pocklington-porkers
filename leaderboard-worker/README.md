# Pigs Might Fly leaderboard

A small Cloudflare Worker that saves scores in a D1 database. There are no passwords or secret keys in this folder, so it's safe in a public repo. The nickname filter's word list is kept out of the repo too: Git ignores `blocked-words.json`.

## Set it up (once)

You need [Node.js](https://nodejs.org) installed. Open a terminal in this folder.

1. Sign in to Cloudflare. This opens your browser, and asks only for the permissions needed here:

   ```
   npx wrangler login --scopes account:read user:read workers_scripts:write d1:write
   ```

2. Create the database:

   ```
   npx wrangler d1 create porkers-leaderboard
   ```

   If it offers to add the database to your config file, say no. Copy the `database_id` it prints into `wrangler.toml`, in place of `PASTE_YOUR_DATABASE_ID_HERE`.

3. Create the tables:

   ```
   npx wrangler d1 execute porkers-leaderboard --remote --file=schema.sql
   ```

4. Put the Worker live:

   ```
   npx wrangler deploy
   ```

   It prints an address ending in `workers.dev`.

5. Send the nickname filter's word list to Cloudflare as a private setting. Scores can't be added until you do this:

   ```
   npx wrangler secret bulk blocked-words.json
   ```

6. Paste the address from step 4 into `pigs-might-fly/config.js`, then commit and push.

## Try it on your computer

From the main repo folder, run `npx http-server -p 8000 -c-1`, then open <http://localhost:8000/pigs-might-fly/>. Use port 8000, because the Worker only accepts this site and that address.

## Remove a score

Swap in the nickname, in lower case:

```
npx wrangler d1 execute porkers-leaderboard --remote --command "DELETE FROM scores WHERE name_key = 'nickname'"
```

You can also do this in the Cloudflare dashboard, in the database's console.

## Change the blocked words

Edit `blocked-words.json` and run step 5 again. Separate words with commas. A plain word only blocks that whole word; put `*` in front to block it anywhere in a nickname. The file is only on your computer, so keep a copy somewhere safe.

## Good to know

- Each nickname appears once per board, with its best score. Nobody owns a nickname, so two people can use the same one.
- A new season starts on 1 August. Old seasons stay in the database.
- It stores the nickname, score and time. It doesn't store IP addresses.
- If you change the game's `SPEED`, `SPACING` or `FIRST_X`, change the matching numbers at the top of `worker.js` and deploy again, or real scores may be refused.

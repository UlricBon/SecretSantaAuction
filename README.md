# Secret Santa Auction

A small, local-network app for running a Secret Santa gift auction. The server is the shared source of truth, so friends can use their phones on the same Wi-Fi without creating online accounts or using an external service.

## Run it

1. Install Node.js 20 or newer.
2. In this folder, run `npm start`.
3. Open `http://localhost:3000` on the computer running the app.
4. The admin access code is printed in the terminal every time the server starts and saved locally in `data/admin-code.txt`.
5. To let friends join from their devices, open `http://<host-computer-local-IP>:3000` while connected to the same Wi-Fi. Allow Node through the computer's private-network firewall if prompted.
6. Sign in as admin and add participants by name. Before the first auction, you can delete participants who were added by mistake.
7. Participants sign in by selecting Participant and entering their name, then enter their own gift hint and select the person they drew from the participant list. The admin can start the first auction after everyone has saved these details.

Game data is stored in `data/game.json` on the host computer. Participant and admin sign-ins are local to the running server; everyone signs in again after a server restart. Keep the host computer running for the duration of the game.

## Game rules

- Each participant starts with $1,000 and contributes one gift. Participants privately enter their own gift hint and select another participant as the person they drew.
- The admin's participant list shows names and whether each person is ready; gift details are hidden until the admin expands a participant's details.
- In Round 1, the admin spins to choose a gift for each regular auction. The gift's participant is the auctioneer and can close their own bidding; the admin can also close it. A Round 1 auction cannot be closed until at least one bid has been placed.
- The admin can reset the spin by cancelling the open round. Any bids are discarded, but balances and penalties are unchanged.
- The spin pointer stays fixed above the wheel and points to the participant whose gift is being auctioned first. The admin can reset the whole game to clear auction history and reopen participant setup while keeping participant names and gift details.
- During Round 1, the person drawn by a gift's owner gets a one-time $200 bidding advantage on that gift only, including in the final paired auction. Their bid may exceed their balance by up to $200; if they win, only the portion above $200 is deducted. The advantage never applies to the other gift or carries over. Round 2 has no draw advantage.
- The opening bid on each gift must be exactly $50. After that, a participant can raise the current high bid by any whole-dollar amount, including $1. Bids cannot exceed the bidder's available balance plus any applicable Round 1 draw advantage.
- The admin auction card highlights each gift's current high bidder and bid amount. A participant's bid box is disabled while they are the current high bidder and becomes available again if someone raises their bid.
- A participant can win only one gift per game round. The game prevents an auction result that would make it impossible to assign all gifts under that round's bidding restrictions.
- When two gifts and two participants remain in either round, both gifts are offered together. The highest bid wins the exact gift it was placed on, and the other participant gets the remaining gift. Only the winning bid is charged; losing bids are not charged. Bids that would leave no valid assignment under the gift restrictions are not accepted.
- When all Round 1 gifts have been assigned, the game pauses for Jeopardy before Round 2. Before the auction starts, the admin can select one participant as the Jeopardy host. The host still takes part in the gift auction but does not buzz in; if every eligible player misses a clue or the admin skips it, the host receives its points and balance amount. The admin selects a clue, and the first eligible participant to buzz in is shown on the admin screen. A correct main answer adds the clue value to that participant's score and auction balance, while an incorrect answer subtracts the clue value from both. If a main clue is answered incorrectly, its answer stays hidden while other participants can still buzz; it is revealed once that clue is resolved. Some clues have a follow-up bonus question. When the admin reveals the bonus, the main clue points are taken back; the original contestant answers directly without buzzing, and the admin judges it with Correct or Incorrect. A correct bonus adds twice the clue value, while an incorrect bonus subtracts twice the clue value and awards twice the clue value to the host. Jeopardy deductions can take participant balances below zero. The admin can skip unrevealed clues or finish Jeopardy early, then resumes the auction with **Finish Jeopardy and continue to Round 2**. Balances carry over without resetting. The same gifts are opened and auctioned again; each gift's Round 1 recipient is its Round 2 auctioneer. Only the admin can close Round 2 auctions. The auctioneer may bid on their own Round 1 gift to keep it; the original gift-giver cannot bid on it. If no one bids on a Round 2 single-gift auction within 20 seconds, the gift is automatically awarded to the auctioneer at no cost. A Round 2 winner replaces their Round 1 gift. If strict Round 1 gift restrictions leave no valid assignment, the app may assign a remaining gift to a participant who received it in Round 1, but that participant still cannot bid on the gift. Round 2 bidding has no $200 drawn-person advantage.
- Each closed auction is one round for the no-bid penalty. After three consecutive rounds without a bid, a participant loses $100; each further three-round stretch deducts $200, then $300, and so on. Any bid resets the streak and penalty progression. Penalties cannot reduce a balance below $0.

## Notes

- This app is intended for a trusted group on a private local network. Participant sign-in uses names only, so anyone who can reach the app and knows a participant's name can act as them, including viewing their private details and bidding. The app does not use HTTPS.
- The admin code is stored in plain text in the local, ignored `data/admin-code.txt` file so it can be printed after every restart. Keep the host computer and this file private. If the file is missing, the next startup generates and saves a replacement code; if it does not match the saved game, startup stops with an error.
- When upgrading an existing game that has no `data/admin-code.txt`, the app generates a replacement admin code once because the previous hashed code cannot be recovered. Participant data and game progress are preserved.
- The admin still signs in with the admin access code; participants do not have access codes.
- Adding or removing participants is locked once the first auction starts; use **Reset game** to reopen setup.
- Existing participants may need to select their drawn person again from the dropdown before they are marked ready; this replaces the previous free-text draw entry with a participant-linked selection.
- `npm test` runs the game-rule tests using Node's built-in test runner.

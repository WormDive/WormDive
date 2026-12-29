# Trained games

These are games that people taught WormDive to play. The app shows them under **Games**, and downloads one when you ask for it. Later, when a better version is in this list, the app replaces the downloaded one by itself. It never replaces what you trained yourself.

A file holds the name of the game and its app, how well it plays, how a new round starts, the keys it uses, and the numbers of a small neural net. It also has a gray picture of at most 32 by 32 points of how the game usually looks. It cannot hold programs. The app checks each file before it uses it, and refuses keys that reach past the game.

## Share yours

1. In WormDive, open **Games**, and press **Share** on a game that has practiced. You see everything the file contains. Enter your name, and your GitHub name if you like, so that people see who made it. Save it.
2. Put the file in this folder.
3. Run `npm run catalog`. It checks the file and adds it to the list.
4. Open a pull request with both changes.

Share single-player games only. When a game is already here, a new file should play better than the old one.

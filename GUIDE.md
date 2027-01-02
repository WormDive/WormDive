# WormDive guide

Everything WormDive can do, in one page. WormDive reads this file to answer questions about itself. The [website](https://wormdive.github.io/docs/) has the same step by step, with pictures.

WormDive lets an AI see and control a Windows PC. Ask by voice or text. It opens apps, clicks, types, scrolls, drags, draws pictures, finds files, searches the web, and tells you when it is done.

## Start

1. Download the .zip from [Releases](https://github.com/WormDive/WormDive/releases) and extract all of it to a folder of your own, such as Documents. To build it from this source instead, see [DEVELOPING.md](DEVELOPING.md).
2. Run **WormDive.exe** and keep its companion files in the same folder. WormDive is not code-signed yet, so Windows may show “Windows protected your PC”. If you downloaded it from the Releases page of this repository, choose **More info > Run anyway**.

A small dark bar opens at the top of the screen. If it is in the way, hold its logo and drag it anywhere, also to another display. It stays there, and **Controls > Look** puts it back at the top. Its buttons are icons. Point at one to see what it does:

- **Microphone**: turn hands-free on or off. Under **Voice > Listening** you can make it a push-to-talk button instead: click and talk, or hold it down while you talk. A click ends about a second and a half after your last word, also when a fan or keyboard is loud, and your mouse and keyboard stay free.
- **People**: write down a meeting
- **Round**: record the sound of the PC and your microphone
- **Gear**: open the WormDive window, with your desktop, the activity, and all settings

More buttons appear while something is on, such as an eye while WormDive [watches for something](#tell-me-when-something-happens).

To set it up:

1. Open the WormDive window with the gear. Under **AI**, choose a company and how to connect. If Codex or Claude Code is already installed and signed in, WormDive finds it and there is nothing to enter. **Set it up step by step** takes you through it: it asks what you have, rings the place to click, and notices when you have signed in. Typing or saying “/login” or “help me set up my AI” opens it too. Being signed in to the Claude app is not enough for a Claude plan, because the app keeps its sign-in to itself.
2. Pick a model and a reasoning level. Both lists come from your own account, with free and best value models first. **Save and test** checks that the model can see and use tools.
3. Click the microphone and say “WormDive, …”, or type in the bar.

### Ways to connect

| Company | Connect with | What it uses |
| --- | --- | --- |
| OpenAI | ChatGPT plan (Codex), or an API key | Your plan's Codex limits, or API billing |
| Claude | Claude plan (Claude Code), or an API key | Your plan's limits, or API billing |
| Google | API key | API billing, with a limited free tier |
| Grok | API key | API billing |
| DeepSeek | API key | API billing |
| Meta | API key | API billing |
| Nous Portal | API key | API billing, with a free model |
| OpenCode | Installed program (OpenCode) | The accounts and models that you connected in OpenCode, or its free models |
| Local or other server | Found by itself on this PC, or an address, with a key if it needs one | Ollama, LM Studio, or any OpenAI-compatible server whose model can use tools. Set its context length to at least 32,000 |

- **Backup** picks what to switch to if this AI runs out, its server is down, or its key is refused, such as an API key after your plan. With **Nothing, stop and tell me**, WormDive asks when it happens whether another AI that you have set up may go on, and says when that one may charge for requests.
- **AI > Compare models** puts the models of all companies in one list, with their prices and how smart they are. **Company** shows only one of them, and **Show** picks a group: the best of each company, free, best value, smartest, other models, and models that cannot see the screen. Tick up to six models to see them side by side, with the best value of each row marked. **Use** picks one. Prices and ratings are looked up once a day from public lists. The request says nothing about you. Intelligence and coding are ratings by Artificial Analysis, as OpenRouter publishes them. Not every model has one.
- A model that cannot see the screen still works in apps and web pages by the names of their controls, and by words that WormDive reads in the picture of a window. It cannot play games, draw, judge pictures, or watch for something without words, except an object that you taught WormDive in a game.
- With an API key you can save several accounts and let WormDive switch between them at a limit.
- With a plan or OpenCode, WormDive starts your own unmodified Codex, Claude Code, or OpenCode and gives it WormDive's tools. It never sees, stores, or asks for that sign-in. The client's own file, shell, and connected tools are turned off for these tasks, so your choice under [what it may do on its own](#what-it-may-do-on-its-own) always applies. The program may already start while you type or talk, so that you wait less. Until you send your request, WormDive gives it nothing of what you type or say. Claude Code and OpenCode can get the instructions of your last task again, which include what WormDive remembers about you. It can stay open for up to 4 minutes without work, to be ready for the next task.
- OpenCode passes your requests and screens on to the company whose model you choose there. That is why WormDive never chooses it by itself.
- Claude's terms allow people to use their own Claude Code with their own account. They do not allow an app to offer Claude plan sign-in to its users. Check with Anthropic before you publish a version of WormDive that includes this connection.
- Other AI programs can also control WormDive. Choose **Copy MCP settings** under **Connections** and paste it into that program. WormDive asks you before each such session, and they never get full access.

## What you can say

Nothing is set up per app. WormDive uses what Windows reports about windows and controls. Where an app reports nothing, such as a remote desktop or a scanned page, it reads the words in the picture of the window, and can click them and wait for them by name. For everything else, such as games, it uses the screen image.

The open app is a map for WormDive, and its buttons are the places on it. “Mute me”, “open the gear”, “turn off shuffle”, or “use the rubber” finds the right button by what it is called, what it means, where it is, and whether it is on, in most cases without the AI. This works in English. When several buttons could be meant, or none fits clearly, the AI decides, and it gets the names and states of the buttons first. WormDive also remembers which click leads to which button, so it can find a setting that is a page away. It keeps this for up to 80 apps, with the names of buttons, tabs, and similar controls only, never lists, text fields, or web pages. Turn off **Repeat steps that worked** under **Personal** if you do not want it to remember this. If it clicks the wrong thing and you say “no, the other one”, it remembers what your words mean in that app. It learns this only from a request with a single click, never from web pages.

Many buttons are only an icon, and not every app tells Windows what they are. WormDive then recognizes about 200 kinds of icons by their look on this PC, such as a microphone, a gear, or a trash can, also crossed out, and it finds the squares of a color palette by their color (“select dark red”). An icon that it does not know can say what it is in its tip. WormDive rests the pointer on it once to read that. It also remembers what the AI called a button that it clicked, so the next time no AI is needed.

- “Open Notepad and type a shopping list for tacos, then save it to my desktop.”
- “Find the budget spreadsheet I changed last week and open it.”
- “Drag these files into the Photos folder.” “Draw a fox in the snow in Paint.” It plans the picture as shapes, mixes the colors, uses the app’s own shape tools and brushes where they give a cleaner result, writes words in the font you like, and paints it with the mouse, usually in a minute or two.
- “Open Discord and join the voice channel in my server.”
- “Look up the three best rated air fryers and write a comparison in a markdown file.”

A web search opens in your default browser with the search engine chosen there. Name another one to use it, as in “search for tents in Edge” or “search for tents on Bing”.

With **Let a small model on this PC decide plain steps** under **AI**, a small model in Ollama or LM Studio can pick the right button for short requests such as “make the text thicker”, without waiting for your AI. It is off at first. It only practices until its guesses match what your AI does, gets nothing but your words and the names in the window, never sends, buys, or deletes anything, and turns itself off when it does not help. WormDive does not use models that run on the servers of Ollama for this.

Everyday commands run on this PC and use no AI at all. They are quick, they work without an account, and the same thing can be said in many ways:

- **Windows and text:** open, close, and arrange apps, save, copy, undo, and scroll. “Snap this window left.” “Open Chrome and Spotify.”
- **Selected text:** “Make this all caps.” “Sort these lines.” “Remove the blank lines.” “Put quotes around this.” “How many words is this?” The new text is put in as plain text, so bold or colored words lose that. Undo brings it back.
- **The PC:** lock, sleep, restart, dark mode, brightness, volume, the volume of a single app (“turn Spotify down”, “make the game quieter than the call”), microphone and which one is used, Wi-Fi, Bluetooth, which speakers play, the power plan, when the screen goes off, and staying awake for a time. It asks before it restarts, shuts down, or signs out.
- **Screenshots:** “Take a screenshot.” “Screenshot this window.” “Screenshot all my screens.” It is saved, copied, and opened at once, without WormDive's own bar. “Snip” lets you mark a part of the screen.
- **Pictures in a request:** paste a copied picture into the text box, or drop picture files onto it, and ask about them.
- **Asking another AI:** “Ask Grok what it thinks about this.” WormDive uses the app of that AI if it is on this PC, and otherwise asks whether to use its website.
- **Making pictures:** “Make me a logo for my bakery.” WormDive makes it with your ChatGPT plan or an API key, and saves, copies, and opens it. “Draw” draws it by hand in your paint app. If it is unclear which you want, WormDive asks once, out loud if you talk to it, and remembers the answer.
- **Numbers and dates:** “What is an 18 percent tip on 64 dollars?” “How many feet is 180 cm?” “How many days until Christmas?” “What time is it in Tokyo?” “Flip a coin.” These are worked out on this PC. Exchange rates, the weather, and the sunset need the AI.
- **Quick answers:** the time, battery, free space, “what is slowing down my PC?”, “what is my IP address?”, “which apps start with Windows?”, your graphics card, the Windows version and its last update, how healthy the disk and the battery are, how hot the PC is, “which app opens my PDFs?”, the song that is playing, and what is on your clipboard.
- **Timers, alarms, and reminders:** “Set a timer for 10 minutes.” “Remind me at 5 to call Mom.” They ring while WormDive runs. One that came due while it was closed is told when it starts.
- **Searches and music:** “Search for tacos.” “Play Thriller by Michael Jackson” uses Spotify if it is installed, and YouTube otherwise.
- **Many files at once:** “Move all PDFs from downloads to documents.” “Sort my downloads by type.” “Zip the pictures on my desktop.” It never replaces a file, and “put the files back” undoes a move.
- **Your apps:** “What apps do I have installed?” “Which apps are the biggest?” “Is Blender up to date?” “Uninstall Blender.” “Install VLC.” “Update my apps.” It names the app, who makes it, and where it comes from, and asks before it changes anything. If a name fits several apps, you choose. Installing and updating need winget, which is part of most newer versions of Windows. Without it, the AI looks for the official page.
- **Printers:** “Which printers do I have?” “What is in the print queue?” “Why is my printer not printing?” “Make the Brother my default printer.” “Clear the print queue.” “Print budget.pdf from my downloads.” It prints PDFs, pictures, and plain text by itself, and other files with their app. It asks before it prints or cancels.
- **Internet and Wi-Fi:** “Why is my internet not working?” checks the cable or Wi-Fi, the address, the router, website names, and the internet, in that order, and says where it ends. “Show the Wi-Fi networks.” “Connect to the Wi-Fi Home.” “Disconnect from the Wi-Fi.” “What is my ping?” “Ping example.com.” “Clear the DNS cache.” It joins networks that Windows knows. For a new one it opens the networks of Windows, and you type the password there. WormDive never asks for it.
- **Displays:** “What is my screen resolution?” “Set the left monitor to 1440p at 144 Hz.” “Rotate my screen.” “Make this my main display.” “Extend my displays.” “Use only the second screen.” After each change WormDive asks whether to keep it, and without an answer in 15 seconds it goes back by itself. It tells whether HDR is on, and opens the page of Windows to switch it.
- **Startup and default apps:** “Stop Spotify from starting with Windows.” “Start Slack when I turn on my PC.” It uses the same switch as the Task Manager, so nothing is lost. An app that is set for everyone on the PC needs administrator rights, and WormDive says so. “Make Firefox my default browser” opens the right page in Settings, because Windows lets only you choose there.
- **A full disk:** “What takes up my disk space?” “Find the five biggest files in my downloads.” It answers after a few seconds, goes on counting in the background, and tells you when it is done. “Stop counting” ends it. It deletes nothing: “free up disk space” opens the page that Windows has for that.
- **A frozen app:** “close the frozen app” ends one that does not respond. It asks first, because unsaved work in it is lost.
- **Programs and services:** “What is running in the background?” “Is the print spooler service running?” “End the OneDrive process.” “Restart Discord.” “Close everything except Chrome and Spotify.” “Give Blender a higher priority.” “Restart the taskbar.” Apps with a window close the normal way, so they can ask about unsaved work. It asks before it ends anything without a window, and never ends what Windows needs.
- **Waiting for you:** “Tell me when my download is done.” “Tell me when the battery is at 20%.” “Tell me when the charger is unplugged.” “Tell me when the app Blender closes.” [More](#tell-me-when-something-happens) needs an AI.
- **Older copies:** “What did I copy earlier?” “Paste what I copied before that.”
- **Calendar and mail:** “What’s on my calendar today?” and “Do I have new emails?” read the classic Outlook app if it is set up, and mail also from a mailbox you added under **Connections**. Otherwise the AI looks at the page you use.

- **Plain shapes:** “Draw a heart.” “Draw two small blue stars and a green octagon.” It reads which shape tools your drawing app has and uses those, so every shape the app offers works. Other plain shapes are calculated. “Make it bigger.” “Rotate it 45 degrees.” “Flip it.” “Make the star green.” These change what was just drawn. A whole picture is planned by the AI.
- **Words in a picture:** “Write "Happy Birthday" in big bold red Comic Sans in Paint.” It types them with the text tool of your drawing app. Then “Change the font to Impact”, “Make it size 40”, “Make it italic and blue”, “Make it say Goodbye”, or “Move the text down”. In an app without a text tool, it draws the letters itself.
- **A whole picture:** “Rotate this picture to the left.” “Flip the image.” “Resize the photo to 800 by 600.” The app in front does it with its own commands.

When you name no app, WormDive asks Windows which of your apps suit the work and picks one, such as Paint for drawing. Say “I don’t like Paint”, “use Krita instead”, or “always use Excel for spreadsheets”, and it remembers that. If you turn down everything it has, it tells you once what would still work best and offers a website.

Whatever needs a choice, an answer, or a closer look goes to the AI, such as “search for the best laptop under $500”. “Go to the YouTube tab” and “Close the YouTube tab” find a tab of the browser in front by its name.

WormDive opens the app or site a request starts with right away: while the AI is still thinking about the rest, and with hands-free or push to talk while you are still speaking. If you hold the keys to talk, it waits until you let go. It also carries out the first steps of a plan while the AI is still writing the later ones, if the AI service sends its answer piece by piece. Larger work, such as a picture or a long text typed into an app, is done in parts: WormDive starts on a small first part while the AI writes the next one. If you chose to approve every step, it stays in one piece. WormDive checks its clicks. When a switch stays as it was, or the click did not reach the control and nothing happens, it asks the app itself to press the control, without the mouse. If that does not help either, the AI hears it and tries something else. What sends, buys, or deletes is never pressed twice, and nothing on a web page is. Switches, checkboxes, and lists to choose from are set directly in apps that allow it, and whole tables are read without scrolling. After each plan, the AI gets only what has changed in the window, which saves time and usage.

Before WormDive says that something is done, it looks at the result itself, on your PC and without another question to the AI: whether the document still counts as not saved, the slider moved, the window closed or got smaller, the page loaded, the message went out, and the file it names is there. If something is wrong, it tries to put that right or tells you. Some apps show nothing that it could check.

When the AI wants to wait for something to load, WormDive goes on as soon as the screen has changed and stands still. A game or video that moves all the time counts as ready after a moment. It never waits longer than the AI said.

Ask “which of these is best?”, “compare these”, or “find the cheapest one”, and WormDive looks over up to 40 things in a list or grid in one go, such as products, files, or the gear in a game. It reads what is there, rests the mouse on things that only show their details that way, and compares them. It clicks nothing, puts the mouse back, and tells you what it could not read clearly. It pauses when you take the mouse or say “hold on”, and goes on afterwards. A game that it is playing rests in the meantime. It reads nothing in private windows and in those you left out.

Ask it to show, find, or explain something on a page, as in “show me where the return policy is”. It marks the words like a highlighter pen, or draws a box around a button. The marks move with the page. They go about 45 seconds after the task, or when a new task starts.

“Open Notepad” leaves a Notepad that you opened alone. It uses a window that WormDive opened before, or opens a new one. “Open another Notepad” always opens a new one, and “Switch to Notepad” uses the one you have open.

“Undo that” right after a task takes the whole task back, over all its apps: text it typed, switches and sliders it changed, windows it opened or moved, files it moved or saved, the volume, dark mode, and the like. Say it again for the task before. It tells you what it could not take back, and why. What was sent, paid, or deleted for good stays, and WormDive says so in the question before it does that. What you changed yourself since then is left alone. If you worked in an app in between, “undo that” is the normal undo of that app, and “undo everything you did” still means the last task. It remembers the last ten tasks until you quit.

After it has drawn a picture, “undo that” removes the whole picture. If an app asks about unsaved changes when you close it, WormDive asks you: choose or say **Save**, **Don’t save**, or **Cancel**.

### While it works

- **Send messages.** Say “tell Dan I am on my way”, and take your time: a dictated message gets longer pauses. If you say “send Dan a message” and stop there, WormDive asks what it should say. It writes the message, shows you the exact words with **Send** and **Don’t send**, and after sending it looks for the message in the chat. If it cannot find it there, it says so. It does not write in a chat that shows another person’s name, or over something you had already typed there. With full access it shows the words for a moment and sends them without asking.
- **Use the PC any time.** WormDive pauses its own clicks and typing when you move the mouse, type, or switch windows. When you have been still for a moment it goes back to its window and continues where it stopped. Its voice keeps talking.
- **“Hold on”, “wait”, “pause”** stops its hands at once, even in the middle of a word. **“Continue”** or **“go ahead”** resumes. While it is paused, other talk in the room is ignored.
- **“Also …”** adds to the task, and “Actually, make it blue” changes it. Say or type it at any time while the task runs. A simple command that runs without the AI is finished first. The AI stops what it is doing and hears you at once, in the same conversation, so it still knows everything it has seen. This works with an API key and with programs such as Codex or Claude Code. You can also speak while your last request is still being sent: it goes out next, and “stop” works at once. After a spoken task, the time for a change starts only when it ends. Later, press the push-to-talk keys and say the change: WormDive knows what the last task was until you quit it.
- **Several tasks at once:** “Meanwhile, find the biggest files in my downloads.” Work that needs no screen, such as files, mail, and lookups, runs side by side, three tasks at a time unless you change it. There is only one mouse, so work on the screen waits its turn. Ask “what are you doing?” or say “stop the download one”.
- **“Slow down”, “faster”, “say that again”, “be quiet”** work during a task. You can also talk while WormDive is speaking. It stops when you say its name, “stop”, “hold on”, or “be quiet”.
- **“Stop”**, the Stop button, **Ctrl+Alt+Esc**, or **Esc** twice ends the task. What WormDive watches for goes on until you say “stop watching”.

### Connections

Under **Connections** you can add APIs, file servers, email accounts, and MCP servers. Then ask for the result, such as “upload the new photos to my website”, “how many orders came in today?”, or “answer the last email from Sam”. WormDive talks to the server directly instead of clicking through a website, which is quicker and uses less of your AI.

- **API**: any web API with a key, a name and password, or no login. Its address has to start with https://, except on your own network.
- **File server**: SFTP, FTPS, or FTP. The first time, WormDive shows the key of an SFTP server and sends your login only after you accept it. If the key changes later, it stops. Before it replaces a file on the server, it keeps the old version on this PC, up to 100 MB per file. Versions older than 30 days are deleted the next time it replaces a file.
- **Email**: reading over IMAP and sending over SMTP. WormDive looks up the servers for your address. Many providers want an app password. Microsoft has turned off passwords for most of its accounts, so use the Outlook app or website for those. Mail that WormDive removes goes to the trash.
- **MCP server**: many services have one, such as Notion, Canva, or Hugging Face. Enter the name and WormDive looks for the address its maker has published, or paste an address, a command, or the JSON text a service gives you. If the service has its own sign-in page, it opens in your browser. A command starts a program on this PC that can do anything you can, so use only ones you trust. “Connect my Notion” opens the right place.

### Browser extension

With its extension, WormDive reads and uses web pages directly instead of looking at the screen. That is quicker, uses less of your AI, and works in tabs behind others while you keep the mouse. So a second task can look something up on a website while the first one works on the screen. “Compare the prices in my open tabs.” “Fill in this form with my address.” “Close everything about shoes.”

Open **Connections** and choose **Set up** under **Browser**. Then open the page for extensions in your browser, turn on **Developer mode**, choose **Load unpacked**, and pick the folder that WormDive shows. This works in Chrome, Edge, Brave, and other browsers made from Chromium. Firefox and Safari are not supported yet.

- Your approval setting counts here too. By default it asks before a click sends, orders, pays, or deletes, and names the button and the website.
- It never fills in passwords, codes, or cards, and it leaves out what stands in such fields.
- Only WormDive on this PC can use the extension. Your browser starts a small helper program for it, and no port on your network is opened.
- Click the WormDive button in the browser to turn it off there.
- Some things need the real mouse, such as choosing a file or drawing. WormDive then uses the screen as before.

**Test** tries an account before you save it. An MCP server is tried when you choose **Connect**. **Only look** keeps WormDive from changing or sending anything through it. Looking runs right away, and changes follow the setting below. Deleting always asks. So does the first email to an address that you did not name yourself, even with **Full access**, because a message could try to trick the AI into passing something on.

### Long jobs in the background

Say “in the background” with a big job, as in “in the background, go through these 200 files and write a summary of each”. It can take hours while you use the PC:

- It works with files, commands, the web, and your connections. In apps it uses windows that stay behind yours, without your mouse and keyboard. It waits when you are in the same window.
- Some apps and most games only listen to the real mouse. Then it says that it needs the screen and waits for its turn.
- It asks only what it may not decide. If you do not answer, the question waits and comes again later, and other jobs go on.
- If your AI plan is used up or the internet is gone, it pauses and goes on by itself. It notes what is done, so it also goes on where it stopped after WormDive or the PC was restarted.
- Ask “what are you doing?” at any time, or look at the list in the window.

### Goals that take days

A move, a tax return, or a long quest takes more than one sitting. WormDive can keep how far you are: what is done, the next step, what did not work, and what shows that all of it is done. When you ask for something that sounds like this, the AI can start such a goal, and the chat says so.

- Say “continue my taxes” and it goes on, also days later. First it checks what the screen shows, because you may have gone on alone.
- Ask “where were we with the move?” or “what are my goals?” for an answer without the AI. Nothing starts until you say “go on”.
- If several goals fit, it asks which one you mean. Say “I finished the tax return” or “delete the tax project”, and it asks before it changes that.
- A bare “continue” is about what is paused or running, if there is something. During a game, what you say is about the game.
- A goal never uses the mouse or starts by itself. After three weeks without a word about it, WormDive asks once whether to keep it, if offers are on.

**Personal > Memory** lists your goals. There you can change, finish, open again, or delete each of them, remove single steps, or turn this off. What is done goes after 30 days, and nothing else goes by itself.

### What it offers by itself

WormDive speaks up first when that helps you:

- You ask for the same thing at about the same time on three days: it offers to do it by itself from then on.
- You ask for the same things one after the other each time: it offers to make them one step.
- You open the same apps after each start of the PC: it offers to open them.
- An app in front of you is stuck, your drive is almost full, a disk reports a fault, or the battery runs low during a job: it warns you.

It is always an offer. It comes at most three times a day, apart from urgent warnings, and never during a game, a film on the full screen, or a meeting. What you turn down twice does not come back. Turn it off under **History** with **Offer help and warn me without being asked**.

### What it may do on its own

Choose this under **Controls**:

- **Full access**: does what you ask without stopping for approval, also when it sends, pays, or deletes. A mistake by the AI can then send a message, spend money, or delete files before you notice. It still asks before it throws away unsaved work, unless you said so in your request, before it closes several windows at once, and before it restarts, shuts down, or signs out. It also asks before your AI looks at a window again and again to tell you when something happens, and before it plans to do something later, when that happens. In a game it always asks before something that costs real money, or when it cannot tell whether it does.
- **Ask when it matters** (the default): asks before it sends, publishes, pays, deletes, accepts terms, or runs a program file.
- **Always ask**: asks before every app it opens and everything it clicks, types, or presses.

With **Ask when it matters**, it also asks once per task before it sells, drops, or destroys something that you have in a game. If you asked for just that, as in “sell my junk”, it does not ask.

**One yes for a whole job:** “Sell these nine, keep what I wear, and spend up to 500.” WormDive shows one question with every thing, its price, what stays, and the limit. After your yes it goes through the list without more questions, in games and when you delete many emails or other things in an app. Before each step it reads the screen again. It stops and asks when a price is different, the limit is reached, something else is selected, a thing is not on the list or is marked as rare, worn, or locked, or when it cannot read it clearly. Your yes ends with the task, when you say something new, when you say no to a step, or when another window is used. It never covers what is gone for good, orders outside of games, or real money. WormDive asks about those each time. With full access outside of games there is no such question, and nothing checks the list or the limit.

The AI can also run commands without a window, with PowerShell, the bash of Git if you have it, and the other programs on your PC. One command can replace many clicks, for example to count, search, rename, or convert files. WormDive checks each command itself:

- One that surely only reads runs right away, unless you chose **Always ask**.
- Any other one follows your choice above. The question shows the whole command.
- One that it recognizes as deleting something for good is always asked about, even with **Full access**. It cannot see what a program or script does inside.

Turn commands off under **Controls** if you do not want them.

The question appears on a small card next to the button it is about, and that button is highlighted. Other questions appear in the bar. Press an answer or say it. For **Allow** and **Decline** say the name first, as in “WormDive, yes”. For a question with several choices, such as **Save**, **Don’t save**, and **Cancel**, the choice is enough. Without an answer in 55 seconds, WormDive does not go ahead.

These checks depend on what an app reports about its controls, so watch sensitive tasks. Other programs that use WormDive never get full access.

### Keys, voice, and the bar

- **Controls** sets the keys for the text box, talking, hands-free, clips, and showing or hiding the bar, and where the bar sits. Side mouse buttons work too. At first they are Ctrl+Shift+Space for the text box, Ctrl+Alt+Space to talk, Ctrl+Alt+H for hands-free, Ctrl+Alt+R for clips, and Ctrl+Alt+W for the bar. The speed of the mouse and keyboard is set there too.
- With several displays, choose under **Overview** which one WormDive uses. **Show preview** shows it there, only on this PC.
- **Fast mode** under **AI** appears when your plan offers it. It answers quicker and uses up the plan faster.
- **Voice** sets the microphone and speakers, with a test for each, its name (the activation term), whether hands-free starts with WormDive, and the reply voice. An answer is read aloud while the AI is still writing it, if the AI service sends it piece by piece. If the chosen microphone or speakers are unplugged, WormDive uses the Windows default until they are back. Voices run on this PC and are free. Speech recognition frees its memory after 5 minutes without use, unless hands-free is on, and loads again when you talk.
- If Windows blocks the microphone, no speakers are found, or the sound is off, a notification says so, at most once a week for each reason. Click it to open the right page of Windows Settings, or turn these notifications off under **Voice**.
- Replies appear in a reply bubble and leave by themselves. Hiding the bar keeps WormDive in the tray. To exit, right-click the tray icon and choose Quit.

### What did they just say?

Say “listen to this PC”, or turn it on under **Voice**. From then on WormDive keeps the last half minute of what the PC plays. Missed something in a call, video, or stream? Ask “what did that person say?” or “what was said in the last 20 seconds?”. It answers on this PC, without the AI. For more, such as “explain what he just meant”, the AI gets the words.

It is off until you turn it on. While it is on, the bar shows a speaker button. Press it, or say “stop listening to this PC”, to turn it off. It hears the PC and not the room, does not tell who spoke, and leaves out WormDive's own voice. The button also appears while WormDive listens for a word you asked for, such as your name. Pressing it ends that too.

### Tell me when something happens

WormDive can watch for something while you do something else. For downloads, the battery, the charger, and apps, a plain sentence is enough. Everything else needs a connected AI, which works out once what to look for. After that your PC watches by itself.

| Say something like | How it watches |
| --- | --- |
| “Tell me when the upload is finished.” | It reads the text of the window or page |
| “Tell me when it says Victory.” | It reads the words in the picture of the game or video |
| “Let me know when Sam writes.” | It waits for a new Windows notification |
| “Tell me when they say my name.” | It listens to what this PC plays |
| “Tell me when the boss is dead.” | Your AI looks at small pictures now and then |
| “Tell me when this window closes.” | It checks whether the window is still open |
| “Tell me when my downloads are done.” | It looks at your Downloads folder |
| “Tell me when that command is done.” | It waits for the end of a command that runs in the background |
| “Tell me when the battery is at 80%.” “… when the PC is plugged in.” | It checks the power of the PC |
| “Tell me when the app Blender closes.” | It checks which apps are open |
| “Tell me when an enemy appears.” | It recognizes an [object](#games) that you taught it |

- **When your AI has to look**, because there are no words to read, WormDive asks you first. It looks about every 10 seconds for 20 minutes, or for an hour about every 30 seconds, and never more than 120 times, and each look counts toward your plan or bill.
- **It can do something then:** “When the render is done, close the app.” It can also run one of your macros or play a game it was trained for. WormDive asks first whether it may. When it happens, this starts as soon as no other task runs, and important steps are asked about as usual. Without an answer in 55 seconds it does not go ahead.
- **To end it**, say “stop watching” or press the eye in the bar. Both also pause the [macros](#plugins-and-macros) that wait for something to happen, until you go on with them under **Plugins > Macros**. The eye also turns off the screen diary. Under **Personal > Memory** you can stop a single one.
- It watches for an hour unless you say how long, for 12 hours at most. For downloads, commands, the power, and apps it is 12 hours from the start, and when your AI has to look, 20 minutes. While the PC is locked, it goes on only for downloads, commands, and the power. Nothing is watched while the PC is asleep. All of it ends when you quit WormDive, except for macros.
- A minimized window cannot be seen. Browsers and apps made like them, such as Discord, also stop updating while they are fully covered. The [browser extension](#browser-extension) solves both for the text of pages and for most videos.
- For covered apps, turn on **Also watch apps and pages that other windows cover** under **Personal > Memory**. It is off by default. While WormDive waits for something in one of them, all such apps then go on working when they are covered. That uses more power, and chat apps may mark messages as read. Minimized windows still stop.

### What did I miss?

Say “turn on the screen diary”, or turn it on under **Personal > Memory**. From then on WormDive keeps the words that were on your screen in the last 30 minutes, or 10 or 60. Then ask “what was that error I just closed?” or “which site had the cheap flights?”.

It is off until you turn it on, and the bar shows an eye while it is on. Press it, or say “turn off the screen diary”, to stop. The eye also ends everything WormDive watches for. The diary keeps no pictures. Private browser windows, password managers, password fields, and the apps and pages you list are left out.

### Translation

- Ask “what did he just say in English?” or “translate the last 20 seconds into Spanish”. This needs “listen to this PC”.
- Say “translate this call” or “translate what they say to German”, or choose a language in the meeting window. WormDive then writes down what is said with the translation below each line. This also works for videos, streams, and past meetings. “Stop translating” ends it.

Without a language, your Windows language is used. The words are recognized on this PC. The lines in another language go to the AI you chose, as text only, in small requests without the screen or the chat. Lines that are clearly in your language are not sent.

WormDive understands English and 24 other European languages. **Plugins > Languages** downloads a second speech model (about 1 GB) for Chinese, Japanese, Korean, Arabic, Hindi, Turkish, and others, for meetings and “what did they just say?”. It is used only when the first one does not understand, and there you also choose which of its languages to listen for.

### Recording sound

Press the **round** button in the bar, or say “start recording” and “stop recording”. WormDive records the sound of the PC and your microphone together. Say “record my voice” or “record the sound of my PC” for only one of them, or choose it under **Voice**. While it records, the button is red and shows the time.

The recording is saved as an .m4a file in **WormDive recordings** in your Music folder, about 60 MB for an hour. “Open my recordings” shows it. It goes to no AI. If WormDive or the PC goes off in between, what was recorded is still there at the next start.

It records sound only. Tell the other people if you record a call. Many places require it.

### Clips of the screen

Say “keep my last moments”, or turn it on under **Voice > Recording**. It is off until then. WormDive then keeps the last 30 seconds of your screen with the sound of the PC, or the last minute or 2 minutes if you choose that. When something happened that you want to keep, press the extra button in the bar or Ctrl+Alt+R, or say “clip that”.

“Record the last 15 seconds” saves only that much, “save the last 20 seconds of audio” only the sound, and “clip that without sound” only the picture. Clips are .mp4 files in **WormDive clips** in your Videos folder. “Show my clips” opens it. Your graphics card makes the video if it can. While nothing moves on the screen, it has almost nothing to do. Right-click the button or say “stop keeping my last moments” to end it.

### Meetings

Press the **people** button, right of the microphone, during a call in any app. A window opens and writes down what is said, from the sound of the PC and from your microphone. Press **Stop** in that window when you are done. If the window of the call has closed, or nobody has talked for 10 minutes, WormDive asks whether the meeting is over, once for each of the two. It never ends one by itself.

- **Names** come from the app: WormDive learns what it shows around or next to the person who is talking, such as the ring in Discord. This takes a few changes of speaker, and earlier lines get the name too.
- Without a name on the screen, voices are told apart by their sound and called Speaker 1, Speaker 2, and so on. Choose a speaker to type a name or to join two that are the same person.
- Everything happens on this PC, except a translation if you turn it on, and no sound is kept. The text is saved in the **meetings** folder in your WormDive data folder until you delete it. **Open file** opens it as a markdown file.
- Music and people who talk at the same time make mistakes more likely.
- Tell the other people that the call is being transcribed. Many places require it.

### Personality

Say “call me Sam”, “talk like a pirate”, or “from now on, keep answers short”. WormDive writes it to **WORMDIVE.md** in its data folder, a plain text file you can also change under **Personal** or in any editor. “Stop calling me that” and “talk normally” undo it. Simple commands that run without the AI use your name but not the way of talking.

### Memory

WormDive keeps what you say that will help in later tasks, such as how you like things done, and skips one-time details. Items it noticed by itself are marked, and the oldest of them make way when there is no more room. It learns only from your own words, not from what is on the screen.

Say “remember that my notes are in Documents” and later tasks can use it. Ask “what do you remember?” to hear it. **Personal** lists everything, removes single items, clears all of it, or turns it off. WormDive refuses to remember passwords, codes, and card numbers.

In a long chat, WormDive sends the newest messages word for word, the older parts that fit your request, and a short outline of the rest. It finds them on this PC, without an extra AI request. So “what was the address I gave you?” also works much later in the same chat. The chat itself is gone when you quit WormDive.

### Steps it can repeat

You do not need special words. WormDive compares what a request means with the things it can do by itself, so “my ears hurt” turns the volume down and “get Chrome out of my face” hides Chrome, without the AI. After that, “a bit more” and “that was too much” work too. When it is not sure, the AI decides, and WormDive remembers what your words meant. Say “no, not that” if it got you wrong, or remove a wording under **Personal**. This works in English and stays on this PC. Requests to send, buy, delete, or shut down are never guessed this way.

When the AI finishes a task, WormDive keeps the steps, with blanks for the names and words that change. Ask for the same thing again, also with another name or message, and it does the steps at once, without the AI. If a step no longer works, the AI takes over from there and WormDive keeps the new steps.

- Some apps and most games draw their own screens. WormDive remembers which key or button led to one, such as a bag or a map, so “open my bag” works the next time without the AI. It checks after each step, and the AI takes over when something has changed. It never goes through a button that buys, sells, sends, deletes, or quits, or presses a key you have forbidden.
- It repeats steps only when your words clearly fit. If they are only similar, the AI gets the old steps as a hint, so it needs fewer tries.
- Tasks that depend on the moment, such as “open the newest email”, always go to the AI. So does anything it has to read for you.
- Sending, paying, and deleting still ask you first, just as they do when the AI does them.
- Clicks on things without a name, scrolling, drags, and drawings are repeated too. WormDive finds such a place again by a small picture of it, also when it moved. For a drawing, the window has to be as large as it was.
- What you write in messages is not kept. Names and those small pictures are, in **skills.json** in the WormDive data folder on this PC, to recognize them again.

### Show it a task

Say “watch me”, or “let me show you how to send the weekly report”, and do the task once yourself. Say “done”, “that’s it”, or “got it?” at the end, or press **Stop** in the bar, which shows **Watching** from the first moment to the last. WormDive then lists the steps it saw. Look through them: nothing is kept until you say “yes”, or give the task a name if it has none yet. From then on, say that name and it does the task.

- **With other words:** right afterwards, say “do it again with Bob and 500” or “the same for March”. Later, say “do what I showed you with Bob”. When it is not clear which word goes where, the AI works it out.
- **To throw it away**, say “never mind” or press the trash can in the bar. “Start over” begins again.
- **To keep something out of it**, say “don’t look”, and “continue” when WormDive can watch again. It also pauses while the PC is locked and while it works on a task itself.
- **It ends by itself** after 3 minutes without a click or key, and after 20 minutes at most. It also ends if the part of WormDive that watches stops, and tells you. You can still say “done” to see the steps for half an hour. Without that they are gone.
- **Passwords are not read.** Enter them yourself when the task runs again. Private browser windows, password managers, and the apps and pages you leave out of the screen diary are left out. Other secrets, such as a card number or a code in an ordinary field, or a PIN that you click, can be seen, so say “don’t look” before you enter them.
- Sending, paying, and deleting still ask you first when it repeats the task.
- “What have I shown you?” lists your tasks. “Forget how to send the weekly report” deletes one, after asking.

For games, see [Games](#games): WormDive learns those by playing.

### Learned steps

**Personal > Learned** lists the steps with how often they worked. Those you showed yourself say so. There you can remove them, go back to earlier steps, or turn this off.

### Learning from mistakes

When a step, a command, or a tool fails during a task and something else works, WormDive notes both when the task is over. If the same thing fails again, the AI hears at once what worked the last time. A replacement that worked twice is used right away, without asking the AI. Requests like an earlier one come with a short note about what went wrong in it.

Saying “no, that’s wrong” right after a task counts too: those steps are not repeated by themselves, and the AI knows that they were not what you wanted.

All of this happens on this PC, without an extra AI request. What you dictated or had typed is left out, and nothing with a password or card number is noted. A note is removed when the step works again, and after 30 days when nothing that works was found. **Personal > Learned** lists the notes under **What went wrong before**, where you can remove each one. **Repeat steps that worked** turns this off too.

With **Repeat steps that worked** on, WormDive can also learn which kinds of tools help with similar requests in different apps. It needs evidence from at least two apps and a clear match to the kind of work. This only helps it choose tools; it never repeats a click in another app or changes what needs approval. Clear the learned tasks to remove these hints as well.

### Did it help?

Steps can run without an error and still change nothing. So WormDive compares what the app shows before and after a task. When you ask “archive my unread emails”, it looks at the number of unread ones. For “turn on dark mode” it looks at the switch, and for “clean up my downloads” at how many files are in the folder. It does this only if your request names something that the app shows. If there is nothing to compare, or if you used the PC yourself meanwhile, it notes nothing.

One try proves nothing. Steps that ran at least three times and hardly ever changed anything are not repeated by themselves any more, and the AI is told to find another way. They count again when they help.

This happens on this PC without an extra AI request. **did-it-help.json** in the data folder keeps the name of what should change, the steps, and how often they helped, unencrypted. The numbers themselves and what was typed are not kept. **Personal > Learned** lists them under **Did it help?**, where you can remove each one. **Repeat steps that worked** turns this off too.

### Games

If a game is open already, “open”, “play”, and “play this game” use that one, also when it is minimized or behind other windows. “Open another one” starts a second. “Play this” and “keep playing” mean music when music was used last, and otherwise the open game. If it runs without showing a window, WormDive asks before it starts it again. A game or app that breaks down while it starts, or right after its first window, is started once more. If that fails too, WormDive stops and tells you.

When the AI does the same few clicks or steps again and again and nothing in the window changes, it is warned after 3 rounds and stopped after about 12 steps, and you hear why. Something you want done many times still works: say how often, as in “click both buttons 20 times”.

WormDive gets better at a game by playing it, as described below. It can also learn a game on this PC without an AI account. The plugin **Game training** adds this to **Games**: choose the open game, press **Watch me play**, and play a few rounds for a minute or two. WormDive copies you and also remembers how you lost. Press **Practice** and it plays on its own for a few minutes, learns from its losses, and keeps the version that did best. If the game shows a score, choose it under **Games**, and it practices for points. It waits while you use the mouse or the keyboard, and goes on when you return to the game or have left the PC for a minute.

Say “play” and the name of the game, and it plays until you take over. That works without the plugin. **Games shared by others** lists trained games from the [games](games) folder of this repository to download. **Share** shows everything that your file would contain and saves it. WormDive never sends it anywhere.

Game training is for games with rounds that end. It works best with the keyboard and a fairly steady picture. It can also copy what you do with the mouse: movements, the left, right, and middle button, and keys held with them. That is new and was only tried in simulated games so far. It knows at most 32 different moves, so it suits simple mouse games and not precise aiming, which works as described below. The wheel and extra buttons are not recorded. With a pen or from a remote PC, WormDive may not see how far the mouse moved, and the page tells you then.

You can record again at any time, also with controls that you did not use before. What it learned stays, and the new controls are added. **Games** keeps the last three versions to go back to. Recordings stay on this PC, are small gray pictures with the game keys and mouse movements while the game was in front, and the words on its screen. **Delete recording** removes them.

**Objects**, also under **Games**, lets WormDive recognize things in a game, such as coins, doors, or enemies, at other angles, sizes, and distances. **Download** fetches the vision model for it once (89 MB). Then open the game, take a picture, draw a box around one of them, and give it a name. Or leave that to your AI: “This is a barrel. Find the others.” After that, ask for what you want, such as “collect the coins” or “turn toward the nearest enemy”. Your AI sets the rules, and WormDive looks many times a second and reacts by itself. It plays on while your AI thinks and improves the rules, so nothing is missed in between. Two or three examples from different sides make it much surer. If it mixes something up, say so, such as “that is a rock, not a coin”.

WormDive plays with everything a game offers, and does it at the same time: it moves, aims, attacks, dodges, and uses abilities. That is new, and was only tried in simulated games so far.

- **It reads the keys from the screen.** Key hints such as “Q Dash” or “Press R to reload” tell it what there is. You can also say it: “E heals”, “right click is the heavy attack”, “block when they come close”.
- **It uses abilities when they help.** Some are for close opponents, some for far ones, some for danger, and some for low health. It waits until each one is ready again, and learns from what distance it works.
- **It keeps notes for each game:** its goal, the keys and what they do, the bars, the rules, and what you told it. It begins with them the next time. **Games > What WormDive knows about your games** shows them, and you can remove any of them. They stay in **game-notes.json** in the WormDive data folder. What the AI needs of them goes to your AI provider with the request.
- **It goes through a level without a target.** “Go through the opening” or “hop along the platforms” works too. Your AI gives the way as a few steps, WormDive carries them out without a gap, notices when it is stuck, and your AI looks again.
- **It checks whether it helps.** If its attacks change nothing or it only gets hit, it says so to your AI, which changes the plan while the round goes on. That happens at most three times in one play.
- In a program that runs many games, say which game it is once, so that the notes of one do not get into another.

You need few words to begin. “Let's practice” or “go play against some bots” is enough: your AI picks the mode, the character, the map, and the start by itself. In a game that is new to it, it first looks at the page with the controls, or looks them up on the web.

What you say while it plays changes how it plays:

- “You keep falling off” or “be more aggressive” changes something at once and is kept for this game. A newer remark takes the place of an older one about the same thing.
- “Don't press Q” takes that key out of the running play and keeps it out. “You can use Q again” brings it back.
- “Stop”, in any way that plainly means it, lets go of every key at once. “Stop attacking” is a correction and does not end the game. If it is not clear which one you mean, WormDive lets go of the keys first and then asks your AI.

While it plays by such a goal, WormDive looks after the round by itself:

- In a replay, a loading screen, or a menu it presses nothing. It goes on when the game does, and ends when the round is over or the wait takes longer than about ten seconds.
- While a bag, shop, map, or pause menu is open, it waits for up to three minutes and then goes on with the round.
- In a menu or shop of a game, it does not click on something without a name that it cannot read. Your AI has to say first what is there.
- Before such a click it also reads the small part of the screen around it, which takes about 30 milliseconds. If a price in real money or a word such as “Buy” stands there, it asks, whatever your AI called the button. The same goes for dragging something onto a place to sell, trade, or throw away.
- When the view ends up at the sky, at the floor, or turned away, it looks around until it finds something to go for again.
- It goes on while you talk to it. A change, such as another target, more time, or “leave the health bars alone”, applies without a break. “Stop” still works at once.
- You or your AI can say what a part of the game is for: a target, something not to aim at, or your own health.
- It does not aim at the health bar of a figure, but it uses it: a bar that gets shorter means that the shots hit, and a bar alone shows where to look for the figure. If the bar itself is the target, say so. Things that belong to the screen and not to the game are left out.
- In games with jumps it learns how long a jump takes and when to begin it.
- It picks things up on the way when no fight is going on, and takes what heals sooner. It reads the key from the prompt, such as “Press E to loot”, and uses it only for taking, opening, and using things, never for what buys, sells, drops, or leaves. In games where it sees its figure from outside, it also learns what gives something when it is walked over, and goes there. Say “pick up everything” or “leave that stuff” at any time. When the bag is full, it stops and tells your AI.
- It follows other numbers on the screen, such as gold, ammunition, energy, the room in a bag, or your level. What a number is comes from its name, from how it behaves, or from your AI. Gold that you spend does not count as a loss. An ability waits while there is not enough of what it costs, and your AI hears when a bag is full or something runs low. A number that is not clear is left alone. What WormDive found out about the numbers of a game, but not how much you had, is kept with what it learned by playing and goes away when you delete that. This is new and has not been tried in a real game yet.
- **It follows who it is after.** In games played with keys, an opponent can be named by where it stands right now. WormDive takes the color that only this figure has and follows it wherever it goes, whether it stands still or runs. Someone with a name over the head can be named by that: “I'm the one with Alex over my head”, or “the one without my name is the enemy”.
- **It sees how a fight goes.** Someone who is hit flies back, and someone who is knocked out is gone. WormDive counts that from the movement alone, for both sides, also where the game shows no bar and no points. Hits and knockouts count for it, and being hit and falling count against it. In games where nobody moves when hit, this tells nothing, and it goes by points and bars as before.
- **It finds out what each key does** to its own figure, such as how high a jump goes, how far a dash carries, and how often an attack hits, and keeps that in its notes for the game.
- **It tunes how it fights,** also where no health bar is shown: from how far it strikes, how quickly it strikes again, and how much it steps back in between. It keeps what brought more hits for fewer taken.
- **It changes the plan when one does not work.** If its attacks hit nobody, or it is hit more than it hits, your AI gets told what was tried already, looks at the last seconds, and tries something else. It looks up once how skilled players play the game and tries their combinations: at the start of a fight for which it only knows single keys, or when nothing else helped. Those that land are kept.
- **It tells figures from everything else that moves.** An opponent goes somewhere and changes its mind, while lights, platforms, and clouds do the same thing again and again. In the first seconds, before it has seen an opponent act, it can still be wrong.
- **It knows the ground it can see.** In games from the side it stays off the edge when an opponent goes over it, and when it is knocked out, it goes back to the ground that it reaches first and saves a jump for the way.
- **It rests when the round is over.** When the screen shows another page than while it played, such as the results, its hands rest after two looks, and the round ends a few seconds later.
- In endless runners and lane games it finds the free way by itself: whatever differs from the ground that the figure has run over is in the way, and it moves aside, jumps, or ducks. This is new and was only tried in a simulated runner so far.
- In games played with keys it can find out by itself what each key is good for. Your AI names the keys, holds, and short sequences of the game. WormDive tries them, notices what happens to the points, to bars on the screen, and to how long a round lasts, and uses what helps in each situation more often. Without being told, it also finds what moves and which figure follows the keys. What it learns is kept for the next time. It starts out clumsy, needs points, a bar, or rounds to learn from, and was only tried in simple simulated games so far. You do not have to say when a key helps either. A key such as one for crouching or using something is tried now and then in different moments, for example when an opponent is close, when health is low, or when nothing goes on. WormDive keeps the moments in which it helped for the next round. It never presses a key that is known to pause, restart, or leave the game, or to buy something.
- After a round it never presses a key or a button that quits, leaves, or buys something.
- When a round went well, it keeps how it was done and begins with that the next time in this game. **Games > What worked in your games** lists this. You can delete each one there. It stays in **game-setups.json** in the WormDive data folder.

It also gets better by playing, with nothing to press and nobody to watch first:

- It scores what it does by everything that the game shows. Points, hits, and what an opponent loses count for it, and its own lost health, falls, and lost rounds count against it. Where a game shows none of that, it goes by how well it aims or how long a round lasts. A round that was won is never counted as a loss.
- It remembers what hurt it and from where, how far its attacks reach, which jump gets over a gap, and how the figure is steered, also one that slides or turns like a vehicle. It begins the next round with all of that. Vehicles that turn only while they drive are still hard for it.
- It begins a round only when everything is ready, and can restart one from the middle. If you want a record and the score and the clock on the screen show that a round cannot reach it any more, it restarts early. After three short rounds it plays one to the end.
- It learns what real targets look like, by shape, proportions, colors, and movement. What its shots hit is preferred. What they never change, or what stays in place on the screen, such as a crosshair, a health bar, or a red sky, comes last.
- It finds out the mouse speed, the delay, and how wide the view is while it plays, for left and right and for up and down, and measures again when they change. After a shot it holds still for one picture, because many games turn first and shoot then.
- It remembers where targets come up. If that is always in one area, it goes back there and waits. Otherwise it looks around in one smooth turn. When things flicker, what is far from the aim has to stay for a moment before it counts. It goes straight to a new target, and follows one softly, more so when it notices that it swings from side to side. How strong all of this is gets tried and learned for each game.
- It learns how far ahead to aim from its single shots, which takes about a minute of shooting instead of many rounds. It also tries other ways to aim on the movement that it has just recorded, and brings only the good ones into the game.
- It tries small changes, such as shooting sooner, keeping more distance, or jumping earlier. A new game begins with an idea from games that are played the same way. It takes turns between the best way so far and the changed one, and keeps a change only when it does better by more than luck. One that is clearly worse is dropped at once. A comparison goes on the next time you play. What it corrects from its shots is checked the same way, and taken back when it lowers the score.
- When a round is over and the screen shows how to go on, such as “Play again”, it begins the next one by itself until you stop it. Say “play one round” if you want just one. Where the screen does not show how, it waits a few seconds for the game or for you to begin it. If nothing happens, your AI looks once. WormDive remembers what you or your AI pressed and does it alone from then on. A button that plays the same round again comes first, and one that turned out to open something else is not pressed again. It never leaves a pause by itself, and never repeats a click on something that costs money or leaves the game.
- In games with the mouse in which the figure can walk, it tries tactics: stepping sideways while it aims, a better distance, which target goes first, backing off when the health is low, and reloading when nobody is there. For the last two it needs a health bar on the screen and the key for reloading.
- About every 10 rounds, your AI can coach it: it gets a short summary and a small picture of the last seconds of a round, and names one change to try. That is one AI call each time. Turn it off under **Games > Let your AI suggest tactics**.
- In games that are played with keys, it also trains a small player of its own from these rounds, and from yours when you take over. With the mouse it only tries that where it can read the points and its usual aim misses most of the time, and never where a visible cursor clicks. The small player gets a few turns, which can go worse than usual. It takes over only after it did clearly better over several whole rounds, and it is given up when it slows the game or does not help.
- The learned player looks and acts at its own pace on this PC. When the screen has not changed, it can reuse the same observation; when a decision runs late, it does not rush through the missed decisions. If the PC is busy, learning in the background gives the game more time. The best version is checked without changing what it learned during the check.
- When independently learned tuning worked in at least two games with the same kinds of mechanics, it can suggest that tuning to a new game. It has to prove itself there too. It does not copy another game's keys, targets, controls or maps. Different kinds of play in a game can keep separate tuning. Other keys, abilities, or bars in the same game go on with the same learning. In a game seen from the side, where the figure falls down, WormDive finds the ground under it, stays on it, comes back when it is over the edge, and jumps only with a reason. If it still falls, say where it has to stay. When it opens the page of a game that shows its keys, it reads and keeps them.
- The next time it begins with the best way so far.
- What it found out about a game stays for the next round and the next start of WormDive: how far the mouse turns the view, how wide it is, the delay, what real targets look like, what belongs to the screen, and how the figure jumps. That is only a beginning. The first turn and the first shots show whether it still fits, for example after another mouse speed or in another level, and what does not fit is found out again. **Start over** forgets it too.

Everything except the coach and that one look happens on this PC and costs no AI calls. Tactics take many rounds, and some rounds go worse because it tries something. In games seen through the eyes of their figure it learns to aim, shoot, and move well in a fight, but it does not plan or learn maps. **Games > Gets better by playing** shows how it goes, returns to an earlier version, starts over, or turns this off. It is kept in **game-learning.json** and the **games** folder in the WormDive data folder.

To tell a menu from a round and to read the points, it reads words in the window of the game on this PC. For the points that is one small place, about twice a second. Otherwise it reads when something looks different, and in the first rounds.

The recognizing happens on this PC, quickly on a graphics card and about once a second without a fast one. Things that are very small, far away, or mostly hidden are missed. What it learned stays in the **objects** folder of the WormDive data folder until you remove it under **Games**.

The ordinary screen preview looks less often when little changes, but a task's request to look still gets a fresh picture. While playing, the quick local player does not wait for the preview or the AI. Small pictures of the last seconds of the current run stay in memory for the AI's next look when needed, and are discarded when the run ends. This is separate from the optional clips of your screen.

### Plugins and macros

**Plugins** lists what is installed. **Get more** shows what you can add, with its version, who made it, and what it can do. **Download** fetches it, checks it, and turns it on. When there is a newer version, **Update** appears next to an installed plugin. **Add from file** imports a .zip or a plugin folder. WormDive shows what such a plugin can do, and it stays off until you allow it. **Open folder** shows each plugin's files. See [plugins/README.md](plugins/README.md) to write one.

**Skills** takes instructions made for other AI programs as they are: a folder or zip with a `SKILL.md`. Each one can be turned on, off, and removed.

**Macros** is a plugin to download and the example to copy. **Learning** notes what worked in your apps and uses it the next time. **Dictionary** teaches WormDive slang such as "fire up Chrome", and your own words: say "When I say lab, I mean Visual Studio Code". **AI team** has the AI apps on your PC, such as Claude or ChatGPT, work together or side by side. **Game training** teaches WormDive to play games. A macro is a list of steps in your own words. Run it by name (“run quick note”), repeat it, schedule it, or let it start each time something happens: a download is done, a notification comes, an app starts or ends, the battery reaches a level, or the PC is plugged in or unplugged. Macros that start by themselves wait until you are not using the PC. **History** can turn a finished task into a macro.

### On your screen

The edge of the screen glows softly from the moment a task first looks at the screen or works on it, until the task ends. While a task can move the mouse, a glow and a short trail follow the cursor, except while it plays a game, where they would take time from the game. Both turn blue while you move the mouse, and back when WormDive takes over again. The AI never sees any of this. Change the color and strength, or turn them off, under **Controls**.

Talking to WormDive never pauses it, and moving the mouse only pauses a task that is using the mouse or keyboard itself.

### Updates

WormDive asks GitHub for the newest release when it starts and then every hour while it is open. If there is one, a small window shows what is new, once for each version and again at the next start. While you work, it waits for a short break and does not take the keyboard away from you: **Download** installs it, and **Cancel** leaves everything as it is. A **!** also appears on the gear and on **About**. **About > Updates** shows both version numbers and what is new. **Download and install** checks the download, replaces the program, and starts it again. Settings, keys, and history stay. If anything goes wrong, the old version is put back. You can turn the automatic check off. It also covers plugins.

### History and errors

**History** has two pages. **Tasks** lists what you asked for and what happened. **Mouse and keyboard** is a map of your screens with every move, click, drag, and key press WormDive made. Point at a mark to see what it was, with the date and time. Your own input is never recorded, and typed text only shows its length. The map stays on this PC for the last 600 inputs. **Clear history** deletes both, and without a history the map is gone when WormDive closes.

When a game ends, its task shows why it ended, how often WormDive could see its target, and how often it was on the target, when known. It records no extra pictures or sound.

If something WormDive needs is missing or blocked on your PC, **Overview** says what, what still works without it, and opens the right place to fix it.

**About > Troubleshooting** lists what went wrong, with the date and time. **App** and **Plugins** switch between WormDive itself and plugins. For a plugin it also shows what its program writes to standard error. **Copy** puts the list on the clipboard for a bug report.

## Talking to WormDive

- Take your time. WormDive waits longer when a sentence sounds unfinished, such as “I want to say…”, and answers soon after one that is complete. One request can take up to a minute.
- When you turn on hands-free it says hello, and while you talk it makes small sounds such as “mhm” in your pauses. Turn both off under **Voice**. To choose the hello yourself, say “greet me with” and your words.

## Privacy

- Speech is turned into text on this PC. Hands-free ignores speech that is not addressed to WormDive. If you call it by the name of another assistant, it asks whether you mean it. With hands-free on, during a task and for a minute after it, you can correct it without the name, such as “no, I meant the other Sam”. What could be about the task then goes to the AI, which decides whether it was meant. Only you open the microphone. With push to talk it is on while you talk, and it stays off while the task is running.
- **Live talk** is a conversation without waiting: the AI hears you, sees your screen when it changes, answers at once, and uses the same tools and approvals. Turn it on under **Voice > Listening**, set the most it may cost in a day, and say “start live talk”. It needs an API key of OpenAI, Gemini, or Grok, and it costs money for each minute. The bar shows how much. At your limit, or without a connection, your usual AI goes on.
- You can turn the activation term off under **Voice**. Then you just talk while hands-free is on, and the AI receives what is said near the microphone.
- The AI you choose receives your request, recent messages of the same conversation, what the last task was, the screen images needed for it, and what WormDive reads for it, such as the names of controls, the text of a page, words in the picture of a window, the results of a file search, or what a command printed. API keys that WormDive recognizes in what a command prints are left out. It also gets the descriptions of the plugins that are turned on. It receives nothing while no task runs, except when it looks for something in a window because you [agreed to that](#tell-me-when-something-happens), you test a connection, WormDive loads the list of models, or you have a meeting translated.
- The hints about which kinds of tools helped are kept in **tool-habits.json** in the data folder, unencrypted. They contain app names and kinds of work and tools, not the words of your requests, contents of windows, or the controls you used. With learning turned off, these hints are not used or updated. The small pictures retained for an active game are held in memory; selected pictures may go to your chosen AI when it looks at that game under the existing screen-sharing permission.
- WormDive has no server of its own. It asks GitHub for updates, which you can turn off, and downloads public model prices at most once a day. It loads the lists of plugins and trained games from GitHub, and the speech model for more languages and the model that recognizes objects from Hugging Face when you ask for them. It looks up MCP servers by the name you type in the public MCP registry. A picture you ask for is made by OpenAI or Google, which get your description and the picture to change. The [privacy guide](https://wormdive.github.io/docs/privacy.html) lists every connection and every file.
- With “listen to this PC” on, the last half minute of the PC’s sound is kept in memory only and is written over all the time. It is turned into words only when you ask, and those words are left out of the history. The AI gets them only if your request needs it, or if you ask it something in the same conversation afterwards. While WormDive listens for a word you asked for, it keeps this sound too. This PC then turns it into words every few seconds, and they are not kept.
- With the screen diary on, the words on your screen are kept in memory only, for up to an hour, and are gone when you turn it off or quit. The AI gets them only when your request is about what was on the screen before, and the history leaves them out.
- While WormDive watches for something you asked for, it reads only what that needs: the text or the picture of that one window or page, your notifications, the sound of this PC, the names in your Downloads folder, the names of open windows, or the state of the battery. This happens on this PC, and what it read is never saved. While it watches, pictures of the window go to your AI only if you agreed to that when WormDive asked.
- When you show WormDive a task, it notes what you click, type, and open in your apps on this PC, from “watch me” until you end it, and the bar shows **Watching** all that time. **Passwords are not read:** in password fields, and in windows that an app protects, it notes only that something was typed. Other secrets that you type in ordinary fields, such as card numbers or codes, can be seen on this PC while it watches, because Windows does not mark them. All of it stays in memory first. WormDive shows you the steps before anything is kept or sent to the AI. If you say no, it forgets them. If you keep them, they are stored in **skills.json** in the data folder, unencrypted, and can hold names of windows and buttons and words you typed. The AI you chose gets the steps of a kept task only when it has to help with a request like it. Only you can start this, no AI and no other program.
- A recording is an ordinary sound file on this PC. It is not encrypted and is not sent anywhere. WormDive records only after you press the button or ask for it. No AI and no other program can start it through WormDive.
- With “keep my last moments” on, the last moments of your screen and its sound are kept in memory only, and the oldest part is dropped all the time. Only what you save becomes a file, in **WormDive clips** in your Videos folder. It shows everything that was on that screen. Neither goes to an AI. An AI can save a clip when you ask in unusual words, but it cannot turn this on. Locking the PC empties the memory. So does leaving it for 3 minutes while nothing moves on the screen, so that the display can turn itself off. It begins again when you are back.
- A meeting is written down on this PC and is not sent to any AI, unless you have it translated. Then the lines in another language go to the AI you chose, as text. The same goes for “what did he say in English?”. The meetings folder is not encrypted.
- Timers and reminders are stored in **reminders.json** in the data folder, unencrypted. The last 20 texts you copied are kept in memory only, until WormDive closes, without those that a password manager marks as private. What is on the clipboard is not sent to an AI when you ask for it with a simple command.
- For its offers, WormDive looks at your history of tasks and at the names of the apps that are open some minutes after the PC starts. **offers.json** in the data folder keeps those names and what you turned down. No AI is asked. **Clear history** deletes it too.
- Goals that take days are stored in **goals.json** in the data folder, unencrypted, with the name of the app, page, or game you were in, and for a page the name of its site if the browser extension is connected. WormDive leaves out passwords, account numbers, email addresses, and full web addresses that it recognizes, and notes no place for private windows and apps you hide from it. Your AI gets a goal when your request is about it. If that is only possible, it gets the name of the goal and can read the notes.
- A job in the background and its notes are stored in **jobs.json** in the data folder, unencrypted, until the job is done.
- What is needed to take a task back, such as the text it typed, is kept in memory only.
- The apps you like and turn down are stored in **app-choices.json** in the data folder.
- “Play … on YouTube” finds the video through DuckDuckGo.
- API keys and the logins of your connections are encrypted with Windows credential protection. A login goes only to the server it was entered for, never to the AI, and WormDive removes it from what the server sends back. What you ask for from a connection, such as the text of an email, does go to the AI you chose. The names, addresses, and settings of connections, and the people you agreed to write to, are in **connections.json** in the data folder, unencrypted. Old versions of files replaced on a server are in **replaced-on-servers** there.
- To find the mail servers for your address, WormDive asks Thunderbird’s public list, your provider, and DNS. It sends only the part after the @.
- The error list keeps the last 600 entries on this PC, unencrypted, with keys and passwords it recognizes left out. It can name files and apps.
- The file **app-maps.json** in your WormDive data folder holds the names of buttons that WormDive saw in your apps and how to get to them. **app-icons.json** holds the names of buttons that show only an icon, each with a tiny gray picture of 16 × 16 points to know it again. Neither is encrypted, and only the names that a task needs go to the AI. **Delete all** next to **Steps and wordings** empties both.
- **screen-maps.json** in the same folder holds the short words on screens that apps and games draw by themselves, and which key or click opened them. Private windows, apps you hide, other PCs, and web pages that are no game are left out. Sentences are not kept. **Personal > Learned** clears it together with the learned steps.
- History keeps about the last 500 tasks in your WormDive data folder, unencrypted. For each task it stores the text of your request, whether you typed or spoke it, and of anything you added to it. It also stores the AI's final reply or the error, but no replies about what you copied or what was said on this PC. It stores the steps, including the start of each command, the time, and how much the AI was used and for what. Steps can name apps, windows, controls, and files. For text that WormDive types into apps, the steps record only its length, but your request or the reply may contain the same words. No images or audio are stored. Memory and WORMDIVE.md are separate unencrypted files in the same folder, and go to the AI you chose with each task. **Clear history** deletes it, and **Keep a history of tasks on this PC** under **History** turns it off.

## Common questions

- **What can you do?** Ask WormDive itself: “what can you do?”, “can you translate a meeting?”, or “where do I change your voice?”. It knows this guide and its own window, tells you how something works, and opens the right page. This also works before an AI is connected.
- **Are you free, or do you cost money?** WormDive itself is free for personal use. The AI that you connect can cost money, such as a plan or an API key. There are free models too, under **AI > Compare models**.
- **Do you run on a Mac, Linux, or a phone?** Not yet. WormDive runs on Windows 10 and 11 with a 64-bit processor, and there is no version for Mac, Linux, or phones.
- **Do you work offline, without the internet?** Partly. Simple commands, voice recognition, and an AI that runs on this PC work without the internet. Any other AI needs it.
- **Do you store my conversations and requests?** On this PC only. History keeps your last tasks in the data folder until you clear it, and you can turn it off under **History**. The AI that you chose receives your request and what it needs to see for it.
- **How do I log in or connect an AI?** Say “log in”, or open **AI** and choose **Set it up step by step**. WormDive shows each step and marks where to click.

## Limits

- Windows blocks control of programs that run as administrator, and of sign-in and permission screens.
- Reaction to what appears on screen is fast (about 10 milliseconds) when WormDive knows what to watch for. In games your AI says once what to go for and which keys there are. This PC then follows every target at each new picture, finds out the mouse speed, aims a moment ahead, and shoots only when it is on target, in 2D and 3D. A target that turns around suddenly can still be missed for a moment. Decisions by the AI take seconds, so it is not suited to fast competitive games.
- While the PC is locked, WormDive watches only for downloads, commands, and the power, and while it is asleep for nothing. It can miss what shows for only a few seconds.
- Words in pictures are read with the text reader of Windows. It needs a language that has one, such as English. You can add one in Windows Settings under **Time & language > Language**. Read words can have wrong letters.
- Web searches through an API key cost about 1 cent each. You can turn them off.

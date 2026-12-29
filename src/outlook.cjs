// Reads today's calendar and the unread mail from the classic Outlook app, when it is set up on this PC.
// It changes nothing. Other calendars and mailboxes are read by the AI on their own page.
const START = String.raw`$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
if(!(Test-Path 'Registry::HKEY_CLASSES_ROOT\Outlook.Application\CLSID') -or !(Get-ChildItem 'HKCU:\Software\Microsoft\Office\*\Outlook\Profiles\*' -ErrorAction SilentlyContinue)){'none';exit}
$was=@(Get-Process OUTLOOK -ErrorAction SilentlyContinue).Count
$o=New-Object -ComObject Outlook.Application
try{$n=$o.GetNamespace('MAPI')
`, END = String.raw`
ConvertTo-Json -Compress -InputObject @($out)}finally{if(!$was){$o.Quit()}}`;
const CALENDAR = START + String.raw`$from=(Get-Date).Date.AddDays(FROM);$to=$from.AddDays(COUNT)
$all=$n.GetDefaultFolder(9).Items;$all.Sort('[Start]');$all.IncludeRecurrences=$true
$out=@($all.Restrict("[Start] < '"+$to.ToString('g')+"' AND [End] > '"+$from.ToString('g')+"'")|select -First 30|%{@{subject=$_.Subject;start=$_.Start.ToString('s');day=$_.AllDayEvent;place=$_.Location}})` + END;
const MAIL = START + String.raw`$all=$n.GetDefaultFolder(6).Items.Restrict('[UnRead] = true');$all.Sort('[ReceivedTime]',$true);$count=$all.Count
$out=@(@{count=$count})+@($all|select -First 5|%{@{from=$_.SenderName;subject=$_.Subject}})` + END;

const ELSEWHERE = 'The classic Outlook app is not set up on this PC. Open the ONE that the user uses in the browser, such as the one with an open tab, read it from the page, and answer in a few sentences. Change nothing there.';

async function calendar(shell, when = 'today') {
  const [from, count, called] = { today: [0, 1, 'today'], tomorrow: [1, 1, 'tomorrow'], week: [0, 7, 'in the next seven days'] }[when];
  const said = await shell(CALENDAR.replace('FROM', from).replace('COUNT', count));
  if (said === 'none') throw new Error(ELSEWHERE.replace('ONE', 'calendar'));
  const events = JSON.parse(said);
  if (!events.length) return 'You have nothing on your calendar ' + called + '.';
  const lines = events.map(({ subject, start, day, place }) => {
    const time = new Date(start);
    return (when === 'week' ? time.toLocaleDateString('en-US', { weekday: 'long' }) + ' ' : '') + (day ? 'all day' : 'at ' + time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) + ', ' + (subject || 'an event without a name') + (place ? ' in ' + place : '');
  });
  return 'You have ' + (events.length === 1 ? 'one event ' : events.length + ' events ') + called + ': ' + lines.join('; ') + '.';
}

async function mail(shell) {
  const said = await shell(MAIL);
  if (said === 'none') throw new Error(ELSEWHERE.replace('ONE', 'mailbox'));
  const [{ count }, ...latest] = JSON.parse(said);
  return unread({ count, latest });
}

function unread({ count, latest }) {
  if (!count) return 'You have no unread emails.';
  return 'You have ' + (count === 1 ? 'one unread email' : count + ' unread emails') + '. ' + (count > latest.length ? 'The latest are ' : count === 1 ? 'It is ' : 'They are ') + latest.map(({ from, subject }) => 'from ' + (from || 'an unknown sender') + ', “' + (subject || 'no subject') + '”').join('; ') + '.';
}

module.exports = { calendar, mail, unread };

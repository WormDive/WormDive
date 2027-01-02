// Words that are said of a game and of everyday things alike. The second list of each was written apart from the code and run once after it was done.
// screens: with the screens Market, Armor, Junk, Quests, Settings, Map, and Skill tree known. opens: only going there is asked for. works: something is to be done.
// loud: the loudness, and never the end of the game. ends: the whole game is to stop. asks: may be either, so the keys rest and the AI decides. on: nothing ends.
// game: with a game open behind other windows, the AI decides. media: music or a video, whatever is open.
module.exports = {
  screens: {
    opens: ['open the market', 'show me my armor', 'go back to the market', 'pull up the map', 'take me to the quest log', 'bring up my skill tree', 'can you open the settings please', 'map', 'the map', 'let me see the quests', 'switch to the armor tab', 'open up the junk tab', 'jump to settings'],
    works: ['sell my junk', 'wear the best armor', 'buy armor', 'repair my armor', 'finish my quests', 'do the quests', 'drop the junk', 'compare my armor', 'show me the best armor', 'open the market and sell everything', 'turn in my quests', 'get rid of the junk', 'junk everything I do not need', 'change the settings', 'get better armor', 'use the map', 'go to the market and buy a shield', 'upgrade armor', 'scrap my junk', 'put a point in the skill tree', 'grab some armor', 'open the cheapest armor'],
  },
  talk: {
    loud: ['turn it down', 'turn it down a bit', 'turn that down please', 'turn this down', 'turn it up', 'turn the sound down', 'volume down', 'louder', 'turn the volume up a little', 'turn it down a lot'],
    ends: ['stop it', 'shut it down', 'stop playing', 'quit it', 'stop everything', 'okay that is enough', 'turn everything off', 'halt', 'stop the game now please', 'give me my mouse back'],
    asks: ['drop it', 'drop that', 'turn it off', 'turn that off', 'switch it off', 'cancel that', 'close it', 'close the game', 'never mind', 'abort it'],
    on: ['drop the sword', 'turn around', 'turn the torch off', 'cancel the trade', 'close the map', 'switch weapons', 'switch it up', 'jump to the ledge', 'next one', 'skip it', 'skip this', 'go back', 'save it', 'save him', 'hit enter', 'hit him', 'again', 'do that again', 'faster', 'turn down the quest', 'drop down', 'cut that rope', 'back up', 'pick that up', 'turn left here', 'I get the controls now', 'I want the mouse slower'],
  },
  behind: {
    game: ['play this', 'play it', 'keep playing', 'play', 'continue', 'go back to playing', 'play that for me', 'resume', 'unpause it', 'get back to playing', 'keep playing this', 'go on and play this', 'play again', 'let’s play this', 'can you play this please', 'start playing'],
    media: ['play some music', 'play the song', 'resume the video', 'keep the music playing', 'play the next song', 'pause the music', 'continue the podcast', 'unpause the video', 'start the music', 'play my playlist', 'put some music on', 'stop the music', 'resume my music', 'play the movie'],
  },
};

// Written apart and run once: 112 of 114 were right. “I want my keyboard back” was not heard as an end, and “again” behind the name of a screen goes to the AI, which does no harm.
module.exports.later = {
  screens: {
    opens: ['go to the armor screen', 'hey open my quests', 'could you show us the market', 'get me to the map', 'armor please', 'bring me to the skill tree', 'open the junk page', 'head over to the market', 'let me look at the map', 'my quests', 'return to the market', 'navigate to the settings menu'],
    works: ['clear out my junk', 'swap my armor for something lighter', 'polish the armor', 'dump all the junk', 'hand in the quests', 'reset the skill tree', 'max out my armor', 'put on the heavy armor', 'check what armor costs', 'trash my junk', 'see which quests are almost done', 'mark the market on the map', 'max the skill tree', 'show the quest with the most gold', 'turn the junk into gold', 'rob the market', 'find a better armor', 'track my quests', 'clean up the junk', 'open the best quest', 'sort armor by weight', 'lock my armor'],
  },
  talk: {
    loud: ['turn it down a little', 'quieter', 'turn it down please', 'can you turn that down', 'turn the music down', 'volume up a bit', 'turn this up', 'turn the sound up a lot'],
    ends: ['no more, stop', 'quit playing', 'stop right now', 'we’re done here now', 'shut everything down', 'I want my keyboard back', 'stop all of this', 'cease'],
    asks: ['okay drop it', 'turn this off', 'just cancel it', 'please drop that', 'switch that off', 'exit the game', 'forget about it', 'leave it alone'],
    on: ['drop your shield', 'turn that lamp on', 'turn off the lights', 'cancel the attack', 'close the chest', 'switch to the bow', 'switch sides', 'jump to the next platform', 'go to the next one', 'skip the cutscene', 'go back to the village', 'save your ammo', 'save the progress', 'hit enter to continue', 'hit that guy', 'once again', 'try that again', 'go a bit faster', 'turn down that offer', 'drop behind the wall', 'cut the rope', 'back off a bit', 'open it', 'shut the door', 'stop shooting the barrels', 'pause the fight when he heals'],
  },
  behind: {
    game: ['go play', 'play this one', 'play this now', 'okay keep playing', 'just play it', 'carry on playing', 'play this for a while', 'back to playing', 'would you play this', 'keep on playing', 'play it again', 'please continue', 'play this thing', 'unpause', 'go ahead and play this', 'let’s keep playing'],
    media: ['play the radio', 'keep playing the song', 'unpause the music', 'play that video', 'resume the movie', 'play something by my favorite band', 'play the last song', 'skip this song', 'continue the video', 'play a podcast', 'play my music', 'start the video', 'pause the video', 'stop the song'],
  },
};

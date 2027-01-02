// What people say about what they are in the middle of, and what only sounds like it. Written before the code that has to understand it.
// Each line: [words, goal it is about, or 0 when it must not be taken for going on with one]. tune is for working on the code. blind and blindToo were each run once
// against the finished code, see test/goals.test.cjs. Each set has goals of its own, so that nothing can be made to fit their words.
module.exports = {
  tune: {
    goals: [{ what: 'File the tax return for 2026', next: 'Enter the travel costs', done: ['Collected the wage slips'] }, { what: 'Move to the new apartment', next: 'Book a truck' }, { what: 'Sort the family photos from 2010 to 2020', next: 'The folder of 2014' }, { what: 'Find the three lost crowns for the old king', next: 'Talk to the ferryman' }, { what: 'Küche renovieren', next: 'Fliesen bestellen' }, { what: 'Aprender guitarra', next: 'Practicar el acorde de fa' }],
    say: [
      ['how about we work on the crowns tonight', 4], ['ugh fine, taxes', 1], ['got an hour to kill, wanna hit those photos', 3], ['soo the apartment move, whats up with that', 2], ['i guess its tax time', 1], ['lets crack on with them pictures', 3],
      ['yo lets go find the rest of those crowns', 4], ['can we knock out the tax thingy', 1], ['whats the deal with the move', 2], ['did i ever finish them photos', 3], ['i gotta get that tax return out of the way', 1], ['uh the king quest', 4],
      ['text return, where was i', 1], ['the crown thing, lets do it', 4], ['back at it with the foe toes', 3], ['ready for more packing and moving', 2], ['machen wir mit der Küche weiter', 5], ['wie weit sind wir mit der Küche', 5], ['die Küche, was war da noch', 5],
      ['seguimos con la guitarra', 6], ['qué me falta de la guitarra', 6], ['quiero practicar más guitarra hoy', 6], ['im in the mood for some photo sorting', 3], ['we should really deal with the travel costs', 1], ['i need to talk to that ferryman still', 4], ['hab grad zeit für die küche', 5],
      ['open the tax folder', 0], ['whats the tax rate in Texas', 0], ['move the mouse to the left', 0], ['take a photo', 0], ['how do you spell guitar', 0], ['who was the first king of France', 0], ['show me my newest photos', 0], ['öffne die Fotos', 0], ['move that file to the desktop', 0], ['play some guitar music', 0],
      ['send the family a message', 0], ['how much does a truck cost', 0], ['is the new folder empty', 0], ['rename the folder to taxes', 0], ['pon música', 0], ['find a new apartment listing near me', 0], ['print my tax return', 0], ['what does a crown cost at the dentist', 0], ['mach das licht an', 0], ['delete the old photos', 0],
    ],
  },
  blind: {
    goals: [{ what: 'Write my thesis about sea birds', next: 'Fix the second chapter', done: ['Made the outline'] }, { what: 'Build a stone castle by the lake', next: 'Finish the north tower' }, { what: 'Plan the wedding in June', next: 'Pick a caterer' }, { what: 'Clean out ten years of emails', next: 'Unsubscribe from newsletters' }, { what: 'Den Führerschein machen', next: 'Theorie üben' }, { what: 'Mettre en ordre les comptes de la maison', next: 'Trier les factures' }],
    say: [
      ['alright bird paper, lets go', 1], ['ok im back, castle time', 2], ['so about that wedding', 3], ['lets chip away at those emails', 4], ['i kinda wanna do a bit of the thesis', 1], ['wheres the castle at', 2], ['what else do we gotta sort for the wedding', 3], ['feel like doing some castle building tonight', 2],
      ['did we ever pick a caterer', 3], ['the thesis isnt gonna write itself', 1], ['need to get through the rest of my old emails', 4], ['hows the north tower looking', 2], ['thesis again, sigh', 1], ['weeding planning, where are we', 3], ['castel by the lake, go', 2], ['how about some wedding stuff after dinner', 3],
      ['lass uns für den Führerschein lernen', 5], ['wie stehts mit dem Führerschein', 5], ['ich will wieder Theorie üben', 5], ['on reprend les comptes', 6], ['où en est-on avec les comptes de la maison', 6], ['il reste des factures à trier', 6], ['you know that second chapter, lets fix it', 1], ['email cleanup round two', 4],
      ['open my email', 0], ['write an email to Jonas', 0], ['what birds live by the sea', 0], ['show me castles in Scotland', 0], ['when is June', 0], ['check my emails', 0], ['build a table with three columns', 0], ['stell den Ton leiser', 0], ['ouvre la fenêtre', 0], ['how long is a thesis usually', 0],
      ['play the wedding march', 0], ['clean the screen', 0], ['mach ein Foto', 0], ['quelle heure est-il', 0], ['what is the lake called', 0], ['open the second chapter in word', 0], ['find the email from the caterer', 0], ['write a birthday card', 0],
    ],
  },
  blindToo: {
    goals: [{ what: 'Learn Italian', next: 'The past tense', done: ['Lesson 12'] }, { what: 'Get my small business registered', next: 'Send in the trade form' }, { what: 'Breed a golden dragon', next: 'Hatch the red egg' }, { what: 'Digitize the old records of grandpa', next: 'Side B of the jazz box' }, { what: 'Die Garage aufräumen und alles verkaufen', next: 'Fahrräder fotografieren' }, { what: 'Organizar el viaje a Perú', next: 'Reservar los hoteles' }],
    say: [
      ['italian, lets do some', 1], ['hmm what about the dragon thing', 3], ['kay business stuff now', 2], ['wanna keep at grandpas records', 4], ['im up for a little italian', 1], ['so that dragon aint gonna breed itself', 3], ['any idea how far along my business registration is', 2], ['lets get them records done already', 4],
      ['that golden dragon, we close or what', 3], ['what was i learning in italian', 1], ['gimme the next bit of italian', 1], ['i should probably get back on the registration', 2], ['grand pas records, remember', 4], ['trayd form, lets get it over with', 2], ['dragon breading, continue', 3], ['the red egg, did it hatch yet', 3],
      ['weiter mit der Garage', 5], ['was ist bei der Garage noch zu tun', 5], ['ich hab jetzt Zeit, die Garage auszumisten', 5], ['vamos con lo del viaje', 6], ['cómo vamos con el viaje a Perú', 6], ['toca seguir con los hoteles de Perú', 6], ['gonna spend my evening on jazz records', 4], ['could use some help with the business thing again', 2],
      ['translate this to italian', 0], ['play some jazz', 0], ['how do you say hello in italian', 0], ['open the business folder', 0], ['what do dragons eat', 0], ['record my screen', 0], ['fotografiere den Bildschirm', 0], ['abre el navegador', 0], ['order italian food', 0], ['whats the weather in Peru', 0],
      ['set a record button', 0], ['show me my business card', 0], ['close the garage app', 0], ['cuánto es doce por ocho', 0], ['find a hotel in Berlin', 0], ['send the form to Mia', 0], ['make the text golden', 0], ['how old is grandpa', 0],
    ],
  },
};

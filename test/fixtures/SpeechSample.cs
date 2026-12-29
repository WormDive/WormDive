using System;
using System.Speech.AudioFormat;
using System.Speech.Synthesis;

internal static class SpeechSample
{
    private static void Main(string[] args)
    {
        using (var speaker = new SpeechSynthesizer())
        {
            speaker.SetOutputToWaveFile(args[0], new SpeechAudioFormatInfo(16000, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
            var command = new PromptBuilder();
            command.AppendBreak(TimeSpan.FromMilliseconds(450));

            for (int i = 1; i < args.Length; i++)
            {
                if (i > 1) command.AppendBreak(TimeSpan.FromMilliseconds(2200));
                // "|" is a short pause inside one sentence.
                string[] parts = args[i].Split('|');
                for (int part = 0; part < parts.Length; part++)
                {
                    if (part > 0) command.AppendBreak(TimeSpan.FromMilliseconds(450));
                    // "~" is a moment to think.
                    string[] thoughts = parts[part].Split('~');
                    for (int thought = 0; thought < thoughts.Length; thought++)
                    {
                        if (thought > 0) command.AppendBreak(TimeSpan.FromMilliseconds(1500));
                        command.AppendText(thoughts[thought]);
                    }
                }
            }
            command.AppendBreak(TimeSpan.FromMilliseconds(2200));
            speaker.Speak(command);
        }
    }
}

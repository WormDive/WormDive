# Words and single letters are no icons. This draws some of them for the training.
import glob
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFont

random.seed(4)
fonts = [f for f in ['segoeui', 'segoeuib', 'arial', 'arialbd', 'tahoma', 'verdana', 'times', 'consola', 'calibri', 'georgia'] if glob.glob('C:/Windows/Fonts/' + f + '.ttf')]
words = 'File Edit View Help Home Save Open New OK Yes No Send Chat 12 3 99+ 1080p Go On Off Settings Search all Fn HD 4K JS py C++ Aa ab Wi En De 7 5 2 24 100% Mo Tu We Q R S W E K M N G D P 8 9 6 4 Sam JD AK LT'.split()
drawn = []
for _ in range(3000):
    word = random.choice(words)
    image = Image.new('L', (64, 64))
    pen = ImageDraw.Draw(image)
    font = ImageFont.truetype('C:/Windows/Fonts/' + random.choice(fonts) + '.ttf', random.choice([14, 18, 22, 28, 36, 46]))
    box = pen.textbbox((0, 0), word, font=font)
    if box[2] - box[0] <= 62:
        pen.text((32 - (box[0] + box[2]) / 2, 32 - (box[1] + box[3]) / 2), word, font=font, fill=255)
        drawn.append(np.array(image))
np.array(drawn, np.uint8).tofile('text.bin')

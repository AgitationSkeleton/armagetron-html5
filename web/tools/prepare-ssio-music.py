"""The Film look's music cues, from the extracted arcade cues (README.txt there says how they
were rendered). Run from the project root with the music_extracted directory as the argument:

    python web/tools/prepare-ssio-music.py <music_extracted>

Writes sound/ssio/{25,27,23,38}.wav (victory, failure, coin tune, game over) and
sound/ssio/charge.wav (the round-start charge-up: four revs, 2 s, ending as the cycles move) at 24 kHz,
with the same anti-alias filter as web/tools/prepare-ssio.py and a fixed -6 dB, since each
extracted file is peak-normalised and the motors mix lower. The ten motor and effect files
that prepare-ssio.py writes are left alone."""
import sys
import wave
from pathlib import Path
import numpy as np

src = Path(sys.argv[1])
out = Path('sound/ssio')
cues = {'25': 'Music/25_victory.wav', '27': 'Music/27_failure.wav', '23': 'Music/23_coin_tune.wav',
        '38': 'Music/38_unknown_38.wav', 'charge': 'Charge_up/chargeup_1F_4rev.wav'}
GAIN = 0.5
for code, rel in cues.items():
    with wave.open(str(src / rel)) as f:
        assert (f.getnchannels(), f.getsampwidth(), f.getframerate()) == (1, 2, 48000), rel
        data = np.frombuffer(f.readframes(f.getnframes()), '<i2').astype(float)
    h = np.sinc(.39*np.arange(-60, 61))*np.blackman(121)
    x = np.convolve(data, h/h.sum(), mode='same')[::2] * GAIN
    x[:48] *= np.linspace(0, 1, 48)
    x[-240:] *= np.linspace(1, 0, 240)
    assert np.std(x) > 50, rel
    with wave.open(str(out/(code+'.wav')), 'wb') as f:
        f.setparams((1, 2, 24000, 0, 'NONE', 'NONE'))
        f.writeframes(np.clip(np.rint(x), -32767, 32767).astype('<i2').tobytes())
    print(code, round(len(x)/24000, 3), 's')

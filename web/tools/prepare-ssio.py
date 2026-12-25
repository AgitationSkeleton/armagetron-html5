"""Run from the project root with the Sustained directory as the argument."""
import sys
import wave
from pathlib import Path
import numpy as np

src = Path(sys.argv[1])
out = Path('sound/ssio')
out.mkdir(exist_ok=True)
# Zero denotes a motor loop, None keeps the entire destruction sound.
clips = {'09':0, '0A':0, '1D':0, '1F':0, '0E':None, '18':.115,
         '2B':.36, '35':.31, '3C':.49, '3F':.085}
for code, length in clips.items():
    path, = src.glob(code + '_*.wav')
    with wave.open(str(path)) as f:
        assert (f.getnchannels(), f.getsampwidth(), f.getframerate()) == (1, 2, 48000)
        data = np.frombuffer(f.readframes(f.getnframes()), '<i2').astype(float)
    # Anti-alias before downsampling for the mixer.
    h = np.sinc(.39*np.arange(-60,61))*np.blackman(121)
    x = np.convolve(data,h/h.sum(),mode='same')[::2]
    if length == 0:
        # Overlap the last 60 ms with the head, then wrap into its next sample.
        n = 1440
        a = np.linspace(0,1,n)
        x[-n:] = x[-n:]*(1-a)+x[:n]*a
        x = x[n:]
    elif length:
        x = x[:round(length*24000)]
        x[:96] *= np.linspace(0,1,96)
        n = min(840,len(x)//3)
        x[-n:] *= np.linspace(1,0,n)
    assert np.std(x)>100
    with wave.open(str(out/(code+'.wav')), 'wb') as f:
        f.setparams((1,2,24000,0,'NONE','NONE'))
        f.writeframes(np.clip(np.rint(x),-32767,32767).astype('<i2').tobytes())

"""Stands in for a NUCLEO on USB: python3 fake-board.py <drives folder> <serial link> <mode>
modes: good, silent, reject. When a .bin arrives it "flashes" it: remounts, then prints like the firmware."""
import os, pty, re, sys, time, tty
drives, link, mode = sys.argv[1:4]
drive = os.path.join(drives, "NODE_L476RG")
os.makedirs(drive, exist_ok=True)
open(os.path.join(drive, "MBED.HTM"), "w").write('<meta http-equiv="refresh" content="0; url=https://os.mbed.com/platforms/?code=07650221"/>')
open(os.path.join(drive, "DETAILS.TXT"), "w").write("Version: 0221\nBuild: Test stand-in\n")
master, slave = pty.openpty()
tty.setraw(slave)
os.symlink(os.ttyname(slave), link)
os.set_blocking(master, False)
print("ready", flush=True)
image = os.path.join(drive, "flight_computer.bin")
say = lambda s: os.write(master, (s + "\r\n").encode())
size = -1
while True:
    time.sleep(0.1)
    if not os.path.exists(image): continue
    if os.path.getsize(image) != size: size = os.path.getsize(image); continue
    if size == 0: continue
    data = open(image, "rb").read()
    open(os.path.join(drives, "received"), "wb").write(data)
    os.remove(image); size = -1
    if mode == "reject": open(os.path.join(drive, "FAIL.TXT"), "w").write("The interface firmware FAILED to reset/halt the target MCU"); continue
    if mode == "silent": continue
    # The GNU build ID note sits in the image: name size 4, id size 20, type 3, "GNU".
    note = data.index(b"\x04\0\0\0\x14\0\0\0\x03\0\0\0GNU\0") + 16
    say("[BOOT] Flight computer, NUCLEO-L476RG, build %s, 80 MHz" % data[note:note + 6].hex())
    say("[OK] MPU6050 at 0x68, WHO_AM_I=0x68")
    say("[FAULT] BMP280 not found at 0x76")

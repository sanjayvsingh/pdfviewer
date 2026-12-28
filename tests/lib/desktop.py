# py desk.py outfile command...   Runs a command on a separate Windows desktop, output to a file.
import sys,ctypes as C,subprocess,msvcrt,os
from ctypes import wintypes as W
u=C.WinDLL('user32',use_last_error=True);k=C.WinDLL('kernel32',use_last_error=True)
class SI(C.Structure):_fields_=[('cb',W.DWORD),('r',W.LPWSTR),('desk',W.LPWSTR),('t',W.LPWSTR)]+[(n,W.DWORD) for n in 'x y xs ys xc yc fa flags'.split()]+[('show',W.WORD),('r2',W.WORD),('r3',C.c_void_p),('i',W.HANDLE),('o',W.HANDLE),('e',W.HANDLE)]
class PI(C.Structure):_fields_=[('p',W.HANDLE),('t',W.HANDLE),('pid',W.DWORD),('tid',W.DWORD)]
u.CreateDesktopW.restype=W.HANDLE;u.CreateDesktopW.argtypes=[W.LPCWSTR,C.c_void_p,C.c_void_p,W.DWORD,W.DWORD,C.c_void_p]
d=u.CreateDesktopW('pdfview-tests',None,None,0,0x10000000,None)
if not d: sys.exit('no desktop %d'%C.get_last_error())
f=open(sys.argv[1],'wb');n=open(os.devnull,'rb');hs=[msvcrt.get_osfhandle(x.fileno()) for x in(f,n)]
for h in hs: os.set_handle_inheritable(h,True)
s=SI();s.cb=C.sizeof(SI);s.desk='pdfview-tests';s.flags=0x100;s.i=hs[1];s.o=s.e=hs[0];p=PI()
if not k.CreateProcessW(None,C.create_unicode_buffer(subprocess.list2cmdline(sys.argv[2:])),None,None,True,0x08000000,None,None,C.byref(s),C.byref(p)): sys.exit('no process %d'%C.get_last_error())
k.WaitForSingleObject(p.p,0xFFFFFFFF);c=W.DWORD();k.GetExitCodeProcess(p.p,C.byref(c));f.close()
open(sys.argv[1],'a').write('exit %d\n'%c.value);sys.exit(c.value)

"""
Ask Windows to run this process on the fast cores, also when its window is in the background.

The laptop's i5-12500H has 4 fast cores (2 threads each) and 8 slow ones. Windows moves programs whose window
isn't in front to the slow cores to save power. A process can opt out of that ("power throttling" off);
it is a request, and it ends with the process. Every worker process has to ask for itself.

Measured (2026-12-24, 8 workers, 4x64, searches per minute): 91 when forced to the slow cores, 194 with the
request, 186 when Windows doesn't throttle anyway.
"""
import ctypes
import sys

PROCESS_POWER_THROTTLING = 4        # which kind of information SetProcessInformation gets
EXECUTION_SPEED = 0x1


class PowerThrottlingState(ctypes.Structure):
    _fields_ = [("Version", ctypes.c_ulong), ("ControlMask", ctypes.c_ulong), ("StateMask", ctypes.c_ulong)]


def use_fast_cores() -> bool:
    """True if Windows accepted the request; False on other systems or old versions (nothing changes then)."""
    if sys.platform != "win32":
        return False
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    kernel32.SetProcessInformation.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
    # ControlMask: I decide about the execution speed; StateMask 0: don't throttle it
    state = PowerThrottlingState(1, EXECUTION_SPEED, 0)
    return bool(kernel32.SetProcessInformation(kernel32.GetCurrentProcess(), PROCESS_POWER_THROTTLING,
                                               ctypes.byref(state), ctypes.sizeof(state)))

// An off-screen, account-free native window for testing the shipped helper.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public class QuickAskBrowserWindowFixture {
    delegate IntPtr WindowProc(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WindowClass {
        public uint style;
        public WindowProc procedure;
        public int classExtra, windowExtra;
        public IntPtr instance, icon, cursor, background;
        public string menuName, className;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Message {
        public IntPtr window;
        public uint message;
        public UIntPtr wparam;
        public IntPtr lparam;
        public uint time;
        public int x, y;
        public uint privateData;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern ushort RegisterClassW(ref WindowClass definition);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateWindowExW(uint extra, string className, string title, uint style,
        int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr param);
    [DllImport("user32.dll")] static extern IntPtr DefWindowProcW(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool PeekMessageW(out Message message, IntPtr window, uint min, uint max, uint remove);
    [DllImport("user32.dll")] static extern bool TranslateMessage(ref Message message);
    [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Message message);
    [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    static readonly WindowProc procedure = DefWindowProcW;

    public static int Main(string[] args) {
        if (args[0] == "--query" || args[0] == "--minimize") {
            var window = new IntPtr(long.Parse(args[1]));
            if (args[0] == "--minimize") ShowWindowAsync(window, 2);
            Console.WriteLine("{\"visible\":" + IsWindowVisible(window).ToString().ToLowerInvariant()
                + ",\"minimized\":" + IsIconic(window).ToString().ToLowerInvariant() + "}");
            return 0;
        }
        var definition = new WindowClass { procedure = procedure, className = "Chrome_WidgetWin_1" };
        if (RegisterClassW(ref definition) == 0) return 2;
        var handle = CreateWindowExW(0, definition.className, "QuickAskAI isolated visibility fixture",
            0x00CF0000, -30000, -30000, 48, 48, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
        if (handle == IntPtr.Zero) return 3;
        File.WriteAllText(Path.Combine(args[0], "window.json"), "{\"pid\":"
            + System.Diagnostics.Process.GetCurrentProcess().Id + ",\"handle\":" + handle.ToInt64() + "}");
        try {
            while (!File.Exists(Path.Combine(args[0], "stop"))) {
                Message message;
                while (PeekMessageW(out message, IntPtr.Zero, 0, 0, 1)) {
                    TranslateMessage(ref message);
                    DispatchMessageW(ref message);
                }
                Thread.Sleep(10);
            }
        } finally { DestroyWindow(handle); }
        return 0;
    }
}

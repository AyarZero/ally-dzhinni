using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("AllY")]
[assembly: AssemblyDescription("AllY · Джинни — локальный клиент")]
[assembly: AssemblyProduct("AllY · Джинни")]
[assembly: AssemblyVersion("0.1.3.0")]
[assembly: AssemblyFileVersion("0.1.3.0")]

namespace AllYLaunchers
{
    internal static class AllYLauncher
    {
        private const int ATTACH_PARENT_PROCESS = -1;
        private static readonly Regex AnsiRegex = new Regex(@"\x1B\[[0-9;?]*[ -/]*[@-~]", RegexOptions.Compiled);
        private static readonly Regex ElectronPctRegex = new Regex(@"Downloading\s+electron[^\r\n]*?(\d{1,3})%", RegexOptions.IgnoreCase | RegexOptions.Compiled);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AttachConsole(int dwProcessId);

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static int Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(
                Path.DirectorySeparatorChar,
                Path.AltDirectorySeparatorChar
            );
            string targetExe = Path.Combine(baseDir, "programma", "Dzhinni.exe");
            string setupPs1 = Path.Combine(baseDir, "ustanovka.ps1");

            if (HasArg(args, new[] { "-proverka", "--proverka", "/proverka", "-check", "--check", "/check" }))
            {
                return RunCheck(baseDir, setupPs1);
            }

            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            if (HasArg(args, new[] { "--preview-ui", "-preview-ui" }))
            {
                return RunPreviewUi();
            }

            string customTarget = GetArgValue(args, new[] { "--target", "-target" });
            bool autoStart = HasArg(args, new[] { "--auto", "-auto", "--silent", "-silent" });
            bool noShortcut = HasArg(args, new[] { "--no-shortcut", "-no-shortcut" });
            bool noSplash = HasArg(args, new[] { "--no-splash", "-no-splash" });

            if (IsCurrentWindow(targetExe) && string.IsNullOrEmpty(customTarget))
            {
                return StartDesktopApp(targetExe, baseDir, noSplash);
            }

            return RunFirstTimeSetupAndStart(baseDir, setupPs1, string.IsNullOrEmpty(customTarget) ? baseDir : customTarget, autoStart, noShortcut);
        }

        private static bool IsCurrentWindow(string targetExe)
        {
            if (!File.Exists(targetExe)) return false;
            var version = FileVersionInfo.GetVersionInfo(targetExe);
            var expected = typeof(AllYLauncher).Assembly.GetName().Version;
            return version.FileMajorPart == expected.Major && version.FileMinorPart == expected.Minor && version.FileBuildPart == expected.Build;
        }

        private static bool HasArg(string[] args, string[] candidates)
        {
            if (args == null) return false;
            foreach (string raw in args)
            {
                if (string.IsNullOrEmpty(raw)) continue;
                string a = raw.Trim().ToLowerInvariant();
                foreach (string c in candidates)
                {
                    if (a == c) return true;
                }
            }
            return false;
        }

        private static string GetArgValue(string[] args, string[] keys)
        {
            if (args == null) return string.Empty;
            for (int i = 0; i < args.Length; i++)
            {
                string raw = (args[i] ?? string.Empty).Trim();
                string low = raw.ToLowerInvariant();
                foreach (string k in keys)
                {
                    if (low == k && i + 1 < args.Length) return args[i + 1].Trim();
                    if (low.StartsWith(k + "=")) return raw.Substring(k.Length + 1).Trim();
                }
            }
            return string.Empty;
        }

        private static int RunCheck(string baseDir, string setupPs1)
        {
            bool attached = AttachConsole(ATTACH_PARENT_PROCESS);
            bool redirected = Console.IsOutputRedirected;
            bool hasOutput = attached || redirected;
            if (!File.Exists(setupPs1))
            {
                string missing = "Не найден файл ustanovka.ps1 рядом с AllY.exe.";
                if (hasOutput) WriteConsole(missing, true, redirected);
                else MessageBox.Show(missing, "AllY · Проверка", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }

            string escapedPs1 = EscapePsSingleQuoted(setupPs1);
            string psCommand =
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " +
                "& '" + escapedPs1 + "' -Proverka";

            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -ExecutionPolicy Bypass -Command \"" + psCommand + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            try
            {
                using (Process proc = Process.Start(psi))
                {
                    string stdout = proc.StandardOutput.ReadToEnd();
                    string stderr = proc.StandardError.ReadToEnd();
                    proc.WaitForExit();

                    string combined = (stdout + Environment.NewLine + stderr).Trim();
                    if (hasOutput)
                    {
                        if (!string.IsNullOrEmpty(stdout)) WriteConsole(stdout.TrimEnd(), false, redirected);
                        if (!string.IsNullOrEmpty(stderr)) WriteConsole(stderr.TrimEnd(), true, redirected);
                    }
                    else
                    {
                        MessageBox.Show(
                            string.IsNullOrEmpty(combined)
                                ? (proc.ExitCode == 0 ? "Проверка завершена успешно." : "Проверка завершилась с ошибкой.")
                                : combined,
                            "AllY · Проверка сборки",
                            MessageBoxButtons.OK,
                            proc.ExitCode == 0 ? MessageBoxIcon.Information : MessageBoxIcon.Warning
                        );
                    }
                    return proc.ExitCode;
                }
            }
            catch (Exception ex)
            {
                string err = "Не удалось запустить проверку: " + ex.Message;
                if (hasOutput) WriteConsole(err, true, redirected);
                else MessageBox.Show(err, "AllY · Проверка сборки", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static int RunPreviewUi()
        {
            using (SetupSplashForm form = new SetupSplashForm(false, AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\', '/'), true))
            {
                int tick = 0;
                var demo = new System.Windows.Forms.Timer();
                demo.Interval = 50;
                demo.Tick += delegate
                {
                    tick++;
                    if (tick == 1) form.SetStage("Проверяю окружение…", "Node.js 24+, Python 3 и Git найдены", 14f, 20f, 2);
                    else if (tick == 10) form.SetStage("Устанавливаю модули моста…", "Загрузка зависимостей из npm", 34f, 44f, 3);
                    else if (tick == 18) form.SetStage("Загружаю движок окна…", "Electron · 56%", 68f, 82f, 5, 56);
                    else if (tick == 44) form.SetStage("Собираю приложение AllY…", "Формирую программу AllY", 90f, 96f, 6);
                    else if (tick == 56) form.MarkSuccess("Готово! Запускаю AllY…", "Открываю окно приложения");
                    else if (tick == 68)
                    {
                        demo.Stop();
                        form.BeginFadeOutAndClose();
                    }
                };
                form.Shown += delegate { demo.Start(); };
                Application.Run(form);
                return 0;
            }
        }

        private static int StartDesktopApp(string targetExe, string workingDir, bool noSplash)
        {
            Process launched = null;
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = targetExe,
                    WorkingDirectory = workingDir,
                    UseShellExecute = true
                };
                launched = Process.Start(psi);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "Не удалось запустить AllY (programma\\Dzhinni.exe):\n" + ex.Message,
                    "AllY · Джинни",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }

            if (noSplash || launched == null)
            {
                return 0;
            }

            using (SetupSplashForm splash = new SetupSplashForm(true))
            {
                int elapsedMs = 0;
                bool closing = false;
                var watcher = new System.Windows.Forms.Timer();
                watcher.Interval = 80;
                watcher.Tick += delegate
                {
                    if (closing) return;
                    elapsedMs += 80;
                    bool done = false;
                    try
                    {
                        launched.Refresh();
                        if (launched.HasExited) done = true;
                        else if (elapsedMs >= 150 && launched.MainWindowHandle != IntPtr.Zero) done = true;
                    }
                    catch
                    {
                        done = elapsedMs >= 150;
                    }

                    if (done || elapsedMs >= 2000)
                    {
                        closing = true;
                        watcher.Stop();
                        splash.BeginFadeOutAndClose();
                    }
                };
                splash.Shown += delegate { watcher.Start(); };
                splash.FormClosed += delegate { watcher.Stop(); watcher.Dispose(); };
                Application.Run(splash);
                return 0;
            }
        }

        private static int RunFirstTimeSetupAndStart(string baseDir, string setupPs1, string initialTargetDir, bool autoStart, bool noShortcut)
        {
            if (!File.Exists(setupPs1))
            {
                MessageBox.Show(
                    "Не найден файл ustanovka.ps1 рядом с AllY.exe.\nРаспакуйте архив AllY полностью в одну папку.",
                    "AllY · Джинни",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return 1;
            }

            int finalExitCode = 1;
            using (SetupSplashForm form = new SetupSplashForm(false, initialTargetDir, autoStart))
            {
                Process activeProc = null;
                bool cancelled = false;
                object procLock = new object();

                Action startInstall = null;
                startInstall = delegate
                {
                    string selectedDir = form.SelectedInstallDir;
                    string targetExe = Path.Combine(selectedDir, "programma", "Dzhinni.exe");
                    var worker = new Thread(delegate()
                    {
                        cancelled = false;
                        int code = ExecuteHiddenSetup(baseDir, setupPs1, selectedDir, targetExe, noShortcut, form, procLock, delegate(Process p) { activeProc = p; }, delegate { return cancelled; });
                        if (cancelled)
                        {
                            finalExitCode = 1;
                            form.BeginFadeOutAndClose();
                            return;
                        }
                        if (code == 0 && File.Exists(targetExe))
                        {
                            form.SetStage("Открываю AllY…", "Проверяю, что окно и локальный мост запустились", 95f, 98f, 7);
                            string receipt = Guid.NewGuid().ToString("N");
                            string readyFile = Path.Combine(selectedDir, ".ally-data", "setup-ready-" + receipt);
                            try
                            {
                                var launchInfo = new ProcessStartInfo
                                {
                                    FileName = targetExe,
                                    WorkingDirectory = selectedDir,
                                    UseShellExecute = false
                                };
                                launchInfo.EnvironmentVariables["ALLY_SETUP_RECEIPT"] = receipt;
                                using (Process launched = Process.Start(launchInfo))
                                {
                                    var deadline = Stopwatch.StartNew();
                                    while (!cancelled && launched != null && !launched.HasExited && !File.Exists(readyFile) && deadline.Elapsed.TotalSeconds < 100)
                                        Thread.Sleep(180);
                                    if (!File.Exists(readyFile))
                                    {
                                        if (launched != null && !launched.HasExited) KillProcessTree(launched);
                                        form.MarkError("Не удалось подтвердить запуск AllY", "Проверь, не осталось ли открытым другое окно AllY. Закрой его и нажми «Повторить». Журнал запуска: .ally-data\\server.err.log.");
                                        return;
                                    }
                                    try { File.Delete(readyFile); } catch (IOException) { }
                                }
                            }
                            catch (Exception ex)
                            {
                                finalExitCode = 1;
                                form.MarkError("Сборка завершена, но окно не открылось", ex.Message);
                                return;
                            }

                            finalExitCode = 0;
                            form.MarkSuccess("AllY запущена", "В окне можно подключить нейросеть и начать работу");
                            form.BeginFadeOutAndClose();
                        }
                        else
                        {
                            finalExitCode = code != 0 ? code : 1;
                        }
                    });
                    worker.IsBackground = true;
                    worker.Start();
                };

                form.StartRequested += delegate { startInstall(); };

                form.RetryRequested += delegate
                {
                    form.ResetForRetry();
                    startInstall();
                };

                form.CancelRequested += delegate
                {
                    cancelled = true;
                    Process toKill = null;
                    lock (procLock) { toKill = activeProc; }
                    if (toKill != null)
                    {
                        KillProcessTree(toKill);
                    }
                    form.BeginFadeOutAndClose();
                };

                if (autoStart) form.Shown += delegate { startInstall(); };
                Application.Run(form);
            }
            return finalExitCode;
        }

        private static int ExecuteHiddenSetup(
            string baseDir,
            string setupPs1,
            string selectedDir,
            string targetExe,
            bool noShortcut,
            SetupSplashForm form,
            object procLock,
            Action<Process> setActiveProc,
            Func<bool> isCancelled)
        {
            string escapedPs1 = EscapePsSingleQuoted(setupPs1);
            string escapedTarget = EscapePsSingleQuoted(selectedDir);
            string command =
                "$OutputEncoding=[System.Text.Encoding]::UTF8; " +
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; " +
                "& '" + escapedPs1 + "' -TargetDir '" + escapedTarget + "'" + (noShortcut ? " -NoShortcut" : string.Empty);

            var psi = new ProcessStartInfo
            {
                FileName = "powershell.exe",
                Arguments = "-NoProfile -ExecutionPolicy Bypass -Command \"" + command + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            var recentErrors = new List<string>();
            object errLock = new object();

            try
            {
                using (Process proc = Process.Start(psi))
                {
                    lock (procLock) { setActiveProc(proc); }

                    Thread outThread = new Thread(delegate()
                    {
                        ReadStreamLines(proc.StandardOutput, delegate(string rawLine)
                        {
                            HandleSetupLine(rawLine, false, form, recentErrors, errLock);
                        });
                    });
                    Thread errThread = new Thread(delegate()
                    {
                        ReadStreamLines(proc.StandardError, delegate(string rawLine)
                        {
                            HandleSetupLine(rawLine, true, form, recentErrors, errLock);
                        });
                    });
                    outThread.IsBackground = true;
                    errThread.IsBackground = true;
                    outThread.Start();
                    errThread.Start();

                    proc.WaitForExit();
                    outThread.Join(1200);
                    errThread.Join(1200);
                    lock (procLock) { setActiveProc(null); }

                    if (isCancelled()) return 1;

                    if (proc.ExitCode == 0 && File.Exists(targetExe)) return 0;

                    string detail = PickErrorSummary(recentErrors, proc.ExitCode);
                    form.MarkError("Не удалось установить AllY", detail);
                    return proc.ExitCode != 0 ? proc.ExitCode : 1;
                }
            }
            catch (Exception ex)
            {
                form.AppendLog("Ошибка запуска PowerShell: " + ex.Message);
                form.MarkError("Не удалось запустить установщик", ex.Message);
                return 1;
            }
        }

        private static void ReadStreamLines(StreamReader reader, Action<string> onLine)
        {
            var sb = new StringBuilder();
            int ch;
            while ((ch = reader.Read()) != -1)
            {
                if (ch == '\r' || ch == '\n')
                {
                    if (sb.Length > 0)
                    {
                        onLine(sb.ToString());
                        sb.Length = 0;
                    }
                }
                else
                {
                    sb.Append((char)ch);
                }
            }
            if (sb.Length > 0) onLine(sb.ToString());
        }

        private static void HandleSetupLine(string rawLine, bool isErr, SetupSplashForm form, List<string> recentErrors, object errLock)
        {
            string line = AnsiRegex.Replace(rawLine ?? string.Empty, string.Empty).Trim();
            if (line.Length == 0) return;

            if (line.StartsWith("@@STEP "))
            {
                string[] parts = line.Substring(7).Split(new[] { '|' }, 4);
                if (parts.Length == 4)
                {
                    float pct;
                    float.TryParse(parts[3], NumberStyles.Float, CultureInfo.InvariantCulture, out pct);
                    int step;
                    int.TryParse(parts[0].Split('/')[0], out step);
                    string title = "Шаг " + parts[0].Replace("/", " из ") + " · " + parts[1];
                    form.SetStage(title, parts[2], pct, Math.Min(98f, pct + 10f), step);
                    form.AppendLog(title + " — " + parts[2]);
                    return;
                }
            }

            bool isDownloadSample = line.StartsWith("@@ELECTRON ", StringComparison.Ordinal);
            if (isDownloadSample)
            {
                int percent;
                if (int.TryParse(line.Substring(11), out percent) && percent > 0 && percent <= 100)
                    ShowDownloadProgress(form, percent);
                return;
            }

            bool isProgressBar = line.IndexOf("Downloading electron", StringComparison.OrdinalIgnoreCase) >= 0;
            if (!isProgressBar)
            {
                form.AppendLog(line);
            }

            if (isErr || IsErrorLike(line))
            {
                lock (errLock)
                {
                    if (recentErrors.Count >= 40) recentErrors.RemoveAt(0);
                    recentErrors.Add(line);
                }
            }

            Match m = ElectronPctRegex.Match(line);
            if (m.Success)
            {
                int pct;
                if (int.TryParse(m.Groups[1].Value, out pct))
                {
                    ShowDownloadProgress(form, Math.Max(0, Math.Min(100, pct)));
                }
            }
        }

        private static void ShowDownloadProgress(SetupSplashForm form, int percent)
        {
            string detail = percent < 100 ? string.Format("Electron · {0}%", percent) : "Проверяю и распаковываю Electron";
            form.SetStage("Шаг 5 из 6 · Загрузка движка окна", detail, 64f + percent * 0.22f, 87f, downloadPercent: percent);
        }

        private static bool IsErrorLike(string line)
        {
            if (line.StartsWith("npm warn", StringComparison.OrdinalIgnoreCase)) return false;
            return line.IndexOf("Не найден", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Нет прав", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Не удалось", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Не установились", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Не загрузился", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Не собралась", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Требуется Node.js", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("npm ERR!", StringComparison.OrdinalIgnoreCase) >= 0
                || line.IndexOf("Error:", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static string PickErrorSummary(List<string> recentErrors, int exitCode)
        {
            for (int i = 0; i < recentErrors.Count; i++)
            {
                string s = recentErrors[i];
                if (s.StartsWith("At ", StringComparison.OrdinalIgnoreCase) || s.StartsWith("+")) continue;
                if (s.StartsWith("CategoryInfo", StringComparison.OrdinalIgnoreCase) || s.StartsWith("FullyQualifiedErrorId", StringComparison.OrdinalIgnoreCase)) continue;
                return s;
            }
            if (recentErrors.Count > 0) return recentErrors[0];
            return string.Format("Установщик завершился с кодом {0}. Откройте «Подробности» ниже.", exitCode);
        }

        private static void KillProcessTree(Process proc)
        {
            try
            {
                var killInfo = new ProcessStartInfo
                {
                    FileName = "taskkill.exe",
                    Arguments = string.Format("/PID {0} /T /F", proc.Id),
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                using (Process kp = Process.Start(killInfo))
                {
                    if (kp != null) kp.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static string EscapePsSingleQuoted(string value)
        {
            return (value ?? string.Empty).Replace("'", "''");
        }

        private static void WriteConsole(string text, bool isError, bool redirected)
        {
            if (!redirected)
            {
                try { Console.OutputEncoding = Encoding.UTF8; } catch { }
            }
            try
            {
                if (isError) Console.Error.WriteLine(text);
                else Console.WriteLine(text);
            }
            catch { }
        }
    }
}

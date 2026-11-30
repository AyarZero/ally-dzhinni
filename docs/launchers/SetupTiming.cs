using System;
using System.Globalization;
using System.IO;

namespace AllYLaunchers
{
    internal sealed class SetupTiming
    {
        private const int Download = 5;
        private const int Build = 6;
        private const int Launch = 7;
        private readonly double[] _sample = new double[Launch + 1];
        private readonly double[] _measured = new double[Launch + 1];
        private string _profilePath;
        private int _step;
        private double _started;
        private int _downloadPercent;
        private double _downloadAt;
        private double _downloadSpeed;
        private double _downloadStarted;

        public void Start(string installDir)
        {
            Array.Clear(_sample, 0, _sample.Length);
            Array.Clear(_measured, 0, _measured.Length);
            _step = 0;
            _started = 0;
            _downloadPercent = 0;
            _downloadAt = 0;
            _downloadSpeed = 0;
            _downloadStarted = 0;
            _profilePath = Path.Combine(installDir, ".ally-data", "setup-timing-v1.txt");
            try
            {
                if (!File.Exists(_profilePath) || new FileInfo(_profilePath).Length > 256) return;
                string[] values = File.ReadAllText(_profilePath).Split(',');
                if (values.Length != _sample.Length) return;
                for (int i = 3; i <= Launch; i++)
                {
                    double seconds;
                    if (double.TryParse(values[i], NumberStyles.Float, CultureInfo.InvariantCulture, out seconds) && seconds > 0 && seconds <= 1800)
                        _sample[i] = seconds;
                }
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        public void Enter(int step, double now)
        {
            if (step <= _step || step > Launch) return;
            if (_step > 0) _measured[_step] = now - _started;
            _step = step;
            _started = now;
        }

        public void ObserveDownload(int percent, double now)
        {
            if (_step != Download || percent <= _downloadPercent) return;
            if (_downloadPercent == 0) _downloadStarted = now;
            else if (now > _downloadAt)
            {
                double rate = (percent - _downloadPercent) / (now - _downloadAt);
                _downloadSpeed = _downloadSpeed == 0 ? rate : _downloadSpeed * 0.75 + rate * 0.25;
            }
            _downloadPercent = percent;
            _downloadAt = now;
        }

        public string Forecast(double now)
        {
            const string pending = "Уточняю время";
            if (_step < 3) return pending;
            double min = 0, max = 0;
            for (int step = _step; step <= Launch; step++)
            {
                double lower, upper;
                double age = step == _step ? Math.Max(0, now - _started) : 0;
                double sample = _sample[step];
                if (step == _step && step == Download && _downloadPercent > 0)
                {
                    age = now - _downloadAt;
                    if (_downloadPercent == 100) { lower = 0; upper = 20; }
                    else
                    {
                        if (_downloadSpeed <= 0 || now - _downloadStarted < 3 || age > 6) return pending;
                        double remaining = (100 - _downloadPercent) / _downloadSpeed;
                        lower = remaining * 0.6;
                        upper = remaining * 1.7 + 20;
                    }
                }
                else if (sample > 0 && (step != Download || step > _step))
                {
                    lower = 0;
                    upper = sample * 2 + 5;
                }
                else if (step == Build) { lower = 0; upper = 30; }
                else if (step == Launch) { lower = 0; upper = 20; }
                else return pending;

                if (age >= upper) return pending;
                min += Math.Max(0, lower - age);
                max += upper - age;
            }

            if (max > 15 * 60) return pending;
            int unit = max <= 60 ? 5 : (max <= 180 ? 15 : 30);
            int from = (int)Math.Floor(min / unit) * unit;
            int to = (int)Math.Ceiling(max / unit) * unit;
            if (from == 0) return "Осталось примерно до " + FormatSeconds(to);
            return "Осталось примерно " + (to <= 60 ? from + "–" + FormatSeconds(to) : FormatSeconds(from) + "–" + FormatSeconds(to));
        }

        public static string FormatSeconds(int seconds)
        {
            if (seconds < 60) return seconds + " сек";
            if (seconds % 60 == 0) return (seconds / 60) + " мин";
            return (seconds / 60) + " мин " + (seconds % 60) + " сек";
        }

        public void Complete(double now)
        {
            if (_step != Launch || string.IsNullOrEmpty(_profilePath)) return;
            _measured[Launch] = now - _started;
            string[] values = Array.ConvertAll(_measured, seconds => Math.Round(seconds, 2).ToString(CultureInfo.InvariantCulture));
            string pending = _profilePath + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllText(pending, string.Join(",", values));
                if (File.Exists(_profilePath)) File.Replace(pending, _profilePath, null);
                else File.Move(pending, _profilePath);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            finally
            {
                try { File.Delete(pending); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
    }
}

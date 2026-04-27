using System.Text;

namespace TallyCollector;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

        using var service = new CollectorService();
        service.Start();

        Application.Run(new MainForm(service));
    }
}

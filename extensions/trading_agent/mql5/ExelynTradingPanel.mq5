//+------------------------------------------------------------------+
//|                                           ExelynTradingPanel.mq5 |
//|  Local panel and lifecycle manager for the Exelyn Trading Agent. |
//|                                                                  |
//|  IMPORTANT BEFORE ATTACHING:                                     |
//|  1. Tools > Options > Expert Advisors > enable Allow DLL imports |
//|     (ShellExecuteW is used to start the local agent silently).   |
//|  2. In the same window enable Allow WebRequest for listed URL,   |
//|     then add exactly: http://127.0.0.1:8765                      |
//|  3. Run `python -m extensions.trading_agent.setup_mt5_panel` once to fill AgentWorkingDir |
//|     and PythonExecutable for this computer.                      |
//+------------------------------------------------------------------+
#property copyright "Exelyn Babu"
#property link      "https://github.com/EXELYN404/exelyn-babu"
#property version   "1.20"

#include <Trade\Trade.mqh>

#import "shell32.dll"
int ShellExecuteW(int hwnd, string operation, string file, string parameters, string directory, int showCmd);
#import

#define SW_HIDE 0

input bool    AutoStartAgent   = true;                         // Start Exelyn Agent when EA is attached
input string  AgentWorkingDir  = "C:\\exelyn-agent";          // Exelyn Agent repository folder
input string  PythonExecutable = "python";                     // python or venv\\Scripts\\python.exe
input string  AgentLaunchArgs  = "main.py --agent trading";          // Start trading mode and FastAPI server
input string  AgentApiUrl      = "http://127.0.0.1:8765";      // Local FastAPI base URL
input string  ServerHost       = "http://127.0.0.1:8765";      // Local or VPS FastAPI URL
input int     InpMagic         = 202699;                       // CTrade magic number
input string  InpSymbol        = "";                           // Empty = current chart symbol
input string  InpTimeframes    = "H4,H1,M15";
input bool    InpAutoTrade     = false;
input double  InpRiskPercent   = 1.0;
input int     InpTimeoutMs     = 15000;
input int     InpVisualTimeoutMs = 60000;                    // Vision analysis timeout
input bool    InpAutoScan       = false;                       // Auto-scan on each new candle
input color   InpPanelBg       = C'18,22,31';
input color   InpPanelFg       = clrWhite;
input color   InpAccent        = C'64,196,255';
input color   InpEntryColor    = C'64,196,255';
input color   InpStopColor     = C'255,92,92';
input color   InpTakeColor     = C'80,220,140';

string g_prefix    = "EXELYN_TRADING_";
string g_bg        = "EXELYN_TRADING_BG";
string g_title     = "EXELYN_TRADING_TITLE";
string g_status    = "EXELYN_TRADING_STATUS";
string g_btnRun    = "EXELYN_TRADING_RUN";
string g_btnMode   = "EXELYN_TRADING_MODE";
string g_btnRestart= "EXELYN_TRADING_RESTART";
string g_btnClear  = "EXELYN_TRADING_CLEAR";
string g_btnAutoScan= "EXELYN_TRADING_AUTOSCAN";
string g_summary   = "EXELYN_TRADING_SUMMARY";
string g_entry     = "EXELYN_TRADING_ENTRY_LINE";
string g_stop      = "EXELYN_TRADING_STOP_LINE";
string g_take      = "EXELYN_TRADING_TAKE_LINE";
string g_drawPrefix = "EXELYN_DRAW_";
CTrade g_trade;

bool   g_autoTrade = false;
bool   g_busy = false;
bool   g_connected = false;
bool   g_serverRunning = false;
bool   g_agentStarted = false;
bool   g_restartPending = false;
uint   g_startedAt = 0;
uint   g_nextLaunchAt = 0;
uint   g_restartAt = 0;
bool   g_autoScan = false;
datetime g_lastAutoScanBar = 0;
string g_lastSummary = "Belum ada analisis. Klik [ANALISA & GAMBAR].";

//+------------------------------------------------------------------+
int OnInit()
  {
   g_autoTrade = InpAutoTrade;
   g_connected = false;
   g_serverRunning = false;
   g_agentStarted = false;
   g_restartPending = false;
   g_autoScan = InpAutoScan;
   g_lastAutoScanBar = 0;
   g_startedAt = 0;
   g_nextLaunchAt = 0;
   CreatePanel();
   UpdateModeButton();
   UpdateAutoScanButton();
   UpdateSummary(g_lastSummary);
   EventSetTimer(3);
   CheckHealth();
   MaybeStartAgent();
   ChartRedraw(0);
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   if(reason == REASON_REMOVE || reason == REASON_CHARTCLOSE)
      ShutdownAgent();
   EventKillTimer();
   ClearChartDrawings();
   ObjectsDeleteAll(0, g_prefix);
   ChartRedraw(0);
  }

void OnTimer()
  {
   if(g_busy)
      return;
   if(g_restartPending)
     {
      if(GetTickCount() >= g_restartAt)
        {
         g_restartPending = false;
         LaunchAgent(true);
        }
      return;
     }
   CheckHealth();
   if(!g_serverRunning)
     {
      if(g_agentStarted && g_startedAt > 0 && GetTickCount() - g_startedAt > 15000)
         g_agentStarted = false;
      MaybeStartAgent();
     }
   if(g_autoScan && g_connected && !g_busy)
     {
      datetime currentBar = iTime(_Symbol, PERIOD_CURRENT, 0);
      if(g_lastAutoScanBar == 0)
         g_lastAutoScanBar = currentBar;
      else if(currentBar != g_lastAutoScanBar)
        {
         g_lastAutoScanBar = currentBar;
         RunVisualAnalysis();
        }
     }
  }

void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
  {
   if(id != CHARTEVENT_OBJECT_CLICK)
      return;
   if(sparam == g_btnRun)
     {
      ObjectSetInteger(0, g_btnRun, OBJPROP_STATE, false);
      RunVisualAnalysis();
      ChartRedraw(0);
      return;
     }
   if(sparam == g_btnClear)
     {
      ObjectSetInteger(0, g_btnClear, OBJPROP_STATE, false);
      ClearChartDrawings();
      ChartRedraw(0);
      return;
     }
   if(sparam == g_btnAutoScan)
     {
      ObjectSetInteger(0, g_btnAutoScan, OBJPROP_STATE, false);
      g_autoScan = !g_autoScan;
      g_lastAutoScanBar = g_autoScan ? iTime(_Symbol, PERIOD_CURRENT, 0) : 0;
      UpdateAutoScanButton();
      UpdateStatus(g_autoScan ? "AUTO-SCAN ON · menunggu candle baru" : "AUTO-SCAN OFF", g_connected);
      ChartRedraw(0);
      return;
     }
   if(sparam == g_btnMode)
     {
      ObjectSetInteger(0, g_btnMode, OBJPROP_STATE, false);
      g_autoTrade = !g_autoTrade;
      UpdateModeButton();
      UpdateStatus(g_connected ? "CONNECTED (READY)" : "Exelyn Agent offline", g_connected);
      ChartRedraw(0);
      return;
     }
   if(sparam == g_btnRestart)
     {
      ObjectSetInteger(0, g_btnRestart, OBJPROP_STATE, false);
      RestartAgent();
      ChartRedraw(0);
     }
  }

//+------------------------------------------------------------------+
//| Agent lifecycle                                                  |
//+------------------------------------------------------------------+
string ApiBase()
  {
   string url = StringLen(ServerHost) > 0 ? ServerHost : AgentApiUrl;
   StringTrimLeft(url);
   StringTrimRight(url);
   while(StringLen(url) > 0 && StringGetCharacter(url, StringLen(url) - 1) == '/')
      url = StringSubstr(url, 0, StringLen(url) - 1);
   return(url);
  }

bool CheckHealth()
  {
   string response = "";
   int status = HttpRequest("GET", "/health", "", response);
   bool server = (status == 200 && JsonBool(response, "agent"));
   bool ready = (server && JsonBool(response, "ok"));
   g_serverRunning = server;
   g_connected = ready;
   if(ready)
      UpdateStatus("CONNECTED (READY)", true);
   else if(server)
      UpdateStatus("AGENT RUNNING · MT5 OFFLINE", false);
   else if(g_agentStarted)
      UpdateStatus("STARTING AGENT...", false);
   else
      UpdateStatus("Exelyn Agent offline", false);
   ChartRedraw(0);
   return(ready);
  }

void MaybeStartAgent()
  {
   if(!AutoStartAgent || g_serverRunning || g_agentStarted || g_restartPending)
      return;
   if(g_nextLaunchAt > 0 && GetTickCount() < g_nextLaunchAt)
      return;
   LaunchAgent(false);
  }

bool LaunchAgent(const bool force)
  {
   if(!AutoStartAgent && !force)
     {
      UpdateStatus("AUTO-START DISABLED", false);
      return(false);
     }
   if(StringLen(AgentWorkingDir) == 0 || StringLen(PythonExecutable) == 0)
     {
      UpdateStatus("AGENT CONFIG ERROR", false);
      UpdateSummary("AgentWorkingDir dan PythonExecutable wajib diisi.\nJalankan: python -m extensions.trading_agent.setup_mt5_panel");
      ChartRedraw(0);
      return(false);
     }
   if(!force && g_serverRunning)
      return(true);
   ResetLastError();
   int result = ShellExecuteW(0, "open", PythonExecutable, AgentLaunchArgs, AgentWorkingDir, SW_HIDE);
   if(result <= 32)
     {
      int code = GetLastError();
      UpdateStatus("AGENT START FAILED", false);
      UpdateSummary("Gagal menjalankan agent (ShellExecuteW=" + IntegerToString(result) + ", error " + IntegerToString(code) + ").\nPeriksa PythonExecutable dan AgentWorkingDir.");
      g_nextLaunchAt = GetTickCount() + 15000;
      ChartRedraw(0);
      return(false);
     }
   g_agentStarted = true;
   g_startedAt = GetTickCount();
   g_nextLaunchAt = 0;
   UpdateStatus("STARTING AGENT...", false);
   UpdateSummary("Menjalankan Exelyn Agent...\n" + PythonExecutable + " " + AgentLaunchArgs + "\n\nMenunggu server lokal siap...");
   ChartRedraw(0);
   return(true);
  }

void ShutdownAgent()
  {
   string response = "";
   HttpRequest("POST", "/shutdown", "{}", response);
   g_serverRunning = false;
   g_connected = false;
   g_agentStarted = false;
  }

void RestartAgent()
  {
   UpdateStatus("RESTARTING AGENT...", false);
   UpdateSummary("Menyalakan ulang Exelyn Agent...");
   ShutdownAgent();
   g_restartPending = true;
   g_restartAt = GetTickCount() + 1200;
   ChartRedraw(0);
  }

//+------------------------------------------------------------------+
//| UI helpers                                                       |
//+------------------------------------------------------------------+
void CreatePanel()
  {
   ObjectCreate(0, g_bg, OBJ_RECTANGLE_LABEL, 0, 0, 0);
   ObjectSetInteger(0, g_bg, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, g_bg, OBJPROP_XDISTANCE, 12);
   ObjectSetInteger(0, g_bg, OBJPROP_YDISTANCE, 22);
   ObjectSetInteger(0, g_bg, OBJPROP_XSIZE, 370);
   ObjectSetInteger(0, g_bg, OBJPROP_YSIZE, 364);
   ObjectSetInteger(0, g_bg, OBJPROP_BGCOLOR, InpPanelBg);
   ObjectSetInteger(0, g_bg, OBJPROP_BORDER_TYPE, BORDER_FLAT);
   ObjectSetInteger(0, g_bg, OBJPROP_BORDER_COLOR, InpAccent);
   ObjectSetInteger(0, g_bg, OBJPROP_BACK, false);
   ObjectSetInteger(0, g_bg, OBJPROP_SELECTABLE, false);

   CreateLabel(g_title, "EXELYN · MT5 TRADING PANEL", 24, 32, InpAccent, 10, true);
   CreateLabel(g_status, "Menghubungi agent...", 24, 54, InpPanelFg, 8, false);

   CreateButton(g_btnRun, "ANALISA & GAMBAR", 24, 96, 154, 26, InpAccent, clrBlack);
   CreateButton(g_btnMode, "MODE: ANALISIS ONLY", 186, 96, 172, 26, C'42,50,65', InpPanelFg);
   CreateButton(g_btnClear, "HAPUS GAMBAR", 24, 128, 154, 26, C'42,50,65', InpPanelFg);
   CreateButton(g_btnAutoScan, "AUTO-SCAN H1: OFF", 186, 128, 172, 26, C'42,50,65', InpPanelFg);
   CreateButton(g_btnRestart, "RESTART AGENT", 24, 160, 334, 26, C'42,50,65', InpPanelFg);

   ObjectCreate(0, g_summary, OBJ_EDIT, 0, 0, 0);
   ObjectSetInteger(0, g_summary, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, g_summary, OBJPROP_XDISTANCE, 24);
   ObjectSetInteger(0, g_summary, OBJPROP_YDISTANCE, 196);
   ObjectSetInteger(0, g_summary, OBJPROP_XSIZE, 334);
   ObjectSetInteger(0, g_summary, OBJPROP_YSIZE, 150);
   ObjectSetInteger(0, g_summary, OBJPROP_BGCOLOR, C'12,15,22');
   ObjectSetInteger(0, g_summary, OBJPROP_COLOR, InpPanelFg);
   ObjectSetInteger(0, g_summary, OBJPROP_BORDER_COLOR, C'42,50,65');
   ObjectSetInteger(0, g_summary, OBJPROP_FONTSIZE, 8);
   ObjectSetInteger(0, g_summary, OBJPROP_READONLY, true);
   ObjectSetInteger(0, g_summary, OBJPROP_SELECTABLE, false);
   ObjectSetString(0, g_summary, OBJPROP_TEXT, g_lastSummary);
  }

void CreateLabel(const string name, const string text, const int x, const int y, const color clr, const int size, const bool bold)
  {
   ObjectCreate(0, name, OBJ_LABEL, 0, 0, 0);
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, size);
   ObjectSetString(0, name, OBJPROP_FONT, bold ? "Arial Bold" : "Arial");
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
  }

void CreateButton(const string name, const string text, const int x, const int y, const int w, const int h, const color bg, const color fg)
  {
   ObjectCreate(0, name, OBJ_BUTTON, 0, 0, 0);
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_XSIZE, w);
   ObjectSetInteger(0, name, OBJPROP_YSIZE, h);
   ObjectSetInteger(0, name, OBJPROP_BGCOLOR, bg);
   ObjectSetInteger(0, name, OBJPROP_COLOR, fg);
   ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, C'42,50,65');
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
   ObjectSetString(0, name, OBJPROP_FONT, "Arial Bold");
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
  }

void UpdateModeButton()
  {
   string text = g_autoTrade ? "MODE: AUTO-TRADE" : "MODE: ANALISIS ONLY";
   ObjectSetString(0, g_btnMode, OBJPROP_TEXT, text);
   ObjectSetInteger(0, g_btnMode, OBJPROP_BGCOLOR, g_autoTrade ? C'170,52,52' : C'42,50,65');
  }

void UpdateAutoScanButton()
  {
   ObjectSetString(0, g_btnAutoScan, OBJPROP_TEXT, g_autoScan ? "AUTO-SCAN H1: ON" : "AUTO-SCAN H1: OFF");
   ObjectSetInteger(0, g_btnAutoScan, OBJPROP_BGCOLOR, g_autoScan ? C'34,92,68' : C'42,50,65');
  }

void UpdateStatus(const string text, const bool connected)
  {
   g_connected = connected;
   ObjectSetString(0, g_status, OBJPROP_TEXT, text);
   ObjectSetInteger(0, g_status, OBJPROP_COLOR, connected ? C'80,220,140' : C'255,92,92');
  }

void UpdateSummary(const string text)
  {
   g_lastSummary = text;
   if(ObjectFind(0, g_summary) >= 0)
      ObjectSetString(0, g_summary, OBJPROP_TEXT, text);
  }

//+------------------------------------------------------------------+
//| HTTP helpers                                                     |
//+------------------------------------------------------------------+
int HttpRequestTimeout(const string method, const string path, const string body, string &response, const int timeoutMs)
  {
   string base = ApiBase();
   if(StringLen(base) == 0)
     {
      response = "AgentApiUrl kosong.";
      return(-1);
     }
   string url = base + path;
   string headers = "Content-Type: application/json\r\nAccept: application/json\r\n";
   char data[];
   if(StringLen(body) > 0)
      StringToCharArray(body, data, 0, StringLen(body), CP_UTF8);
   char result[];
   string result_headers;
   ResetLastError();
   int status = WebRequest(method, url, headers, timeoutMs, data, result, result_headers);
   if(status == -1)
     {
      response = "WebRequest gagal (error " + IntegerToString(GetLastError()) + "). Izinkan " + base + " di MT5 Options > Expert Advisors.";
      return(-1);
     }
   response = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   return(status);
  }

int HttpRequest(const string method, const string path, const string body, string &response)
  {
   return(HttpRequestTimeout(method, path, body, response, InpTimeoutMs));
  }

//+------------------------------------------------------------------+
//| Analysis                                                         |
//+------------------------------------------------------------------+
string TimeframeString()
  {
   string value = EnumToString(_Period);
   StringReplace(value, "PERIOD_", "");
   return(value);
  }

string VisibleBarsJson()
  {
   int count = (int)MathMin(100, Bars(_Symbol, PERIOD_CURRENT));
   string result = "";
   int index = 0;
   for(int shift = count - 1; shift >= 0; shift--)
     {
      datetime stamp = iTime(_Symbol, PERIOD_CURRENT, shift);
      double high = iHigh(_Symbol, PERIOD_CURRENT, shift);
      double low = iLow(_Symbol, PERIOD_CURRENT, shift);
      if(stamp <= 0 || high <= 0 || low <= 0)
         continue;
      if(StringLen(result) > 0)
         result += ",";
      result += "{\"bar_index\":" + IntegerToString(index) +
                ",\"timestamp_unix\":" + IntegerToString((long)stamp) +
                ",\"high\":" + DoubleToString(high, _Digits) +
                ",\"low\":" + DoubleToString(low, _Digits) + "}";
      index++;
     }
   return("[" + result + "]");
  }

string OHLCVJson(const ENUM_TIMEFRAMES timeframe, const int count)
  {
   MqlRates rates[];
   int copied = CopyRates(_Symbol, timeframe, 0, count, rates);
   if(copied <= 0)
      return("[]");
   string result = "";
   for(int index = 0; index < copied; index++)
     {
      if(StringLen(result) > 0)
         result += ",";
      result += "{\"time\":" + IntegerToString((long)rates[index].time) +
                ",\"open\":" + DoubleToString(rates[index].open, _Digits) +
                ",\"high\":" + DoubleToString(rates[index].high, _Digits) +
                ",\"low\":" + DoubleToString(rates[index].low, _Digits) +
                ",\"close\":" + DoubleToString(rates[index].close, _Digits) +
                ",\"tick_volume\":" + IntegerToString((long)rates[index].tick_volume) + "}";
     }
   return("[" + result + "]");
  }

string MarketDataJson()
  {
   return("{\"H4\":" + OHLCVJson(PERIOD_H4, 220) +
          ",\"H1\":" + OHLCVJson(PERIOD_H1, 220) +
          ",\"M15\":" + OHLCVJson(PERIOD_M15, 220) + "}");
  }

string AccountJson()
  {
   return(StringFormat(
      "{\"login\":%s,\"balance\":%s,\"equity\":%s,\"free_margin\":%s,\"margin_level\":%s,\"currency\":\"%s\",\"leverage\":%s}",
      IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN)),
      DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2),
      DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2),
      DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2),
      DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_LEVEL), 2),
      JsonEscape(AccountInfoString(ACCOUNT_CURRENCY)),
      IntegerToString((long)AccountInfoInteger(ACCOUNT_LEVERAGE))));
  }

string SymbolInfoJson()
  {
   return(StringFormat(
      "{\"digits\":%s,\"point\":%s,\"trade_tick_size\":%s,\"trade_tick_value\":%s,\"volume_min\":%s,\"volume_max\":%s,\"volume_step\":%s}",
      IntegerToString((long)SymbolInfoInteger(_Symbol, SYMBOL_DIGITS)),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_POINT), 10),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE), 10),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE), 10),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN), 8),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX), 8),
      DoubleToString(SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP), 8)));
  }

string ImageBase64(const string fileName)
  {
   int handle = FileOpen(fileName, FILE_READ | FILE_BIN);
   if(handle == INVALID_HANDLE)
      return("");
   int size = (int)FileSize(handle);
   if(size <= 0)
     {
      FileClose(handle);
      return("");
     }
   uchar data[];
   ArrayResize(data, size);
   int read = FileReadArray(handle, data, 0, size);
   FileClose(handle);
   if(read <= 0)
      return("");
   uchar key[1];
   key[0] = 0;
   uchar encoded[];
   int length = CryptEncode(CRYPT_BASE64, data, key, encoded);
   if(length <= 0)
      return("");
   return(CharArrayToString(encoded, 0, length, CP_UTF8));
  }

void ExecuteVisualTrade(const string decision, const double lotSize, const double stopLoss, const double takeProfit)
  {
   if(!g_autoTrade)
      return;
   if(lotSize <= 0 || stopLoss <= 0 || takeProfit <= 0)
     {
      UpdateStatus("AUTO-TRADE: lot/SL/TP tidak valid", false);
      return;
     }
   g_trade.SetExpertMagicNumber((ulong)InpMagic);
   g_trade.SetDeviationInPoints(20);
   bool sent = false;
   if(decision == "BUY")
      sent = g_trade.Buy(lotSize, _Symbol, 0.0, stopLoss, takeProfit, "Exelyn visual");
   else if(decision == "SELL")
      sent = g_trade.Sell(lotSize, _Symbol, 0.0, stopLoss, takeProfit, "Exelyn visual");
   if(sent && g_trade.ResultRetcode() == TRADE_RETCODE_DONE)
      UpdateStatus("AUTO-TRADE EXECUTED · " + decision + " · lot " + DoubleToString(lotSize, 2), true);
   else
      UpdateSummary("AUTO-TRADE gagal.\nRetcode: " + IntegerToString((long)g_trade.ResultRetcode()) + "\n" + g_trade.ResultComment());
  }

void RunVisualAnalysis()
  {
   if(g_busy)
      return;
   if(!g_connected)
     {
      UpdateSummary("Exelyn Agent belum siap.\nStatus: " + (g_serverRunning ? "AGENT RUNNING · MT5 OFFLINE" : "STARTING AGENT...") + "\nTunggu hingga CONNECTED (READY).");
      ChartRedraw(0);
      return;
     }
   g_busy = true;
   UpdateStatus("ANALYZING CHART (VISION)...", g_connected);
   UpdateSummary("Mengambil screenshot chart dan mengirim ke Vision LLM...");
   ChartRedraw(0);

   string fileName = "exelyn_chart_snap.png";
   ResetLastError();
   if(!ChartScreenShot(0, fileName, 1280, 720, ALIGN_RIGHT))
     {
      UpdateStatus("SCREENSHOT FAILED", false);
      UpdateSummary("ChartScreenShot gagal (error " + IntegerToString(GetLastError()) + ").");
      g_busy = false;
      ChartRedraw(0);
      return;
     }
   string imagePath = TerminalInfoString(TERMINAL_DATA_PATH) + "\\MQL5\\Files\\" + fileName;
   string imageBase64 = ImageBase64(fileName);
   string symbol = (StringLen(InpSymbol) > 0) ? InpSymbol : _Symbol;
   double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   string payload = StringFormat(
      "{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"image_path\":\"%s\",\"image_base64\":\"%s\"," +
      "\"visible_bars_time_map\":%s,\"market_data\":%s,\"bid\":%s,\"ask\":%s,\"spread\":%s," +
      "\"account\":%s,\"symbol_info\":%s,\"auto_execute\":%s,\"risk_percent\":%s}",
      JsonEscape(symbol), TimeframeString(), JsonEscape(imagePath), imageBase64,
      VisibleBarsJson(), MarketDataJson(), DoubleToString(bid, _Digits), DoubleToString(ask, _Digits),
      IntegerToString((long)SymbolInfoInteger(_Symbol, SYMBOL_SPREAD)), AccountJson(), SymbolInfoJson(),
      g_autoTrade ? "true" : "false", DoubleToString(InpRiskPercent, 2));
   string response = "";
   int status = HttpRequestTimeout("POST", "/analyze_visual", payload, response, InpVisualTimeoutMs);
   if(status != 200)
     {
      UpdateSummary("Analisis visual gagal.\n" + response);
      UpdateStatus("VISION ANALYSIS FAILED · HTTP " + IntegerToString(status), false);
      g_busy = false;
      ChartRedraw(0);
      return;
     }

   int drawn = RenderChartDrawings(response);
   string decision = JsonString(response, "decision");
   string summary = JsonString(response, "summary");
   double entry = JsonNumber(response, "entry_price");
   double stop = JsonNumber(response, "stop_loss");
   double take = JsonNumber(response, "take_profit");
   double rr = JsonNumber(response, "risk_reward");
   double confidence = JsonNumber(response, "confidence");
   if(StringLen(summary) == 0)
      summary = "Decision: " + decision + "\nEntry: " + DoubleToString(entry, _Digits) + "\nSL: " + DoubleToString(stop, _Digits) + "\nTP: " + DoubleToString(take, _Digits) + "\nR:R: " + DoubleToString(rr, 2);
   summary = summary + "\nDrawings: " + IntegerToString(drawn);
   UpdateSummary(summary);
   DrawLevel(g_entry, entry, InpEntryColor, "ENTRY");
   DrawLevel(g_stop, stop, InpStopColor, "STOP LOSS");
   DrawLevel(g_take, take, InpTakeColor, "TAKE PROFIT");
   string mode = g_autoTrade ? "AUTO-TRADE" : "ANALYSIS ONLY";
   UpdateStatus("CONNECTED (READY) · " + decision + " · confidence " + DoubleToString(confidence, 0) + "% · " + mode, true);
   double lotSize = JsonNumber(response, "lot_size");
   string serverMode = JsonString(response, "execution_mode");
   if(g_autoTrade && (decision == "BUY" || decision == "SELL"))
     {
      if(serverMode == "LIVE_EXECUTION")
         ExecuteVisualTrade(decision, lotSize, stop, take);
      else
         UpdateSummary("AUTO-TRADE diblokir: server dalam mode " + (StringLen(serverMode) > 0 ? serverMode : "READ_ONLY") + ". Aktifkan MT5_ALLOW_LIVE_EXECUTION=true di server.");
     }
   g_busy = false;
   ChartRedraw(0);
  }

//+------------------------------------------------------------------+
//| Visual renderer: parses chart_drawings and paints MT5 objects    |
//+------------------------------------------------------------------+
int FindArrayKey(const string json, const string key)
  {
   int position = StringFind(json, "\"" + key + "\"");
   if(position < 0)
      return(-1);
   return(StringFind(json, "[", position));
  }

datetime DrawingTime(const string objectJson, const string key)
  {
   double value = JsonNumber(objectJson, key);
   if(value <= 0)
      return(0);
   return((datetime)(long)value);
  }

color DrawingColor(const string colorType)
  {
   string value = colorType;
   StringToUpper(value);
   if(value == "BEARISH")
      return(clrCrimson);
   if(value == "FVG")
      return(clrGold);
   return(clrDodgerBlue);
  }

void AddDrawingLabel(const string text, const datetime time, const double price, const color clr, const int index)
  {
   if(StringLen(text) == 0)
      return;
   string name = StringFormat("%sLABEL_%d", g_drawPrefix, index);
   if(!ObjectCreate(0, name, OBJ_TEXT, 0, time, price))
      return;
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
   ObjectSetString(0, name, OBJPROP_FONT, "Arial");
   ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_LEFT);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetInteger(0, name, OBJPROP_BACK, false);
  }

void AddRectangle(const string name, const datetime start, const double top, const datetime end, const double bottom, const color clr)
  {
   if(!ObjectCreate(0, name, OBJ_RECTANGLE, 0, start, top, end, bottom))
      return;
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_FILL, true);
   ObjectSetInteger(0, name, OBJPROP_BACK, true);
   ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
  }

void RenderZone(const string objectJson, const int index)
  {
   datetime start = DrawingTime(objectJson, "time_start");
   datetime end = DrawingTime(objectJson, "time_end");
   if(start <= 0)
      start = iTime(_Symbol, PERIOD_CURRENT, 0);
   if(end <= start)
      end = start + PeriodSeconds(_Period);
   double top = JsonNumber(objectJson, "price_top");
   double bottom = JsonNumber(objectJson, "price_bottom");
   if(top <= 0 || bottom <= 0)
      return;
   if(top < bottom)
     {
      double swap = top;
      top = bottom;
      bottom = swap;
     }
   color clr = DrawingColor(JsonString(objectJson, "color_type"));
   string name = StringFormat("%sZONE_%d", g_drawPrefix, index);
   AddRectangle(name, start, top, end, bottom, clr);
   AddDrawingLabel(JsonString(objectJson, "label"), end, top, clr, index);
  }

void RenderTrendline(const string objectJson, const int index)
  {
   datetime time1 = DrawingTime(objectJson, "time1");
   datetime time2 = DrawingTime(objectJson, "time2");
   double price1 = JsonNumber(objectJson, "price1");
   double price2 = JsonNumber(objectJson, "price2");
   if(time1 <= 0 || time2 <= 0 || price1 <= 0 || price2 <= 0 || time1 == time2)
      return;
   if(time2 < time1)
     {
      datetime swapTime = time1;
      time1 = time2;
      time2 = swapTime;
      double swapPrice = price1;
      price1 = price2;
      price2 = swapPrice;
     }
   string name = StringFormat("%sTREND_%d", g_drawPrefix, index);
   if(!ObjectCreate(0, name, OBJ_TREND, 0, time1, price1, time2, price2))
      return;
   string style = JsonString(objectJson, "style");
   StringToUpper(style);
   ObjectSetInteger(0, name, OBJPROP_COLOR, InpAccent);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
   ObjectSetInteger(0, name, OBJPROP_RAY_LEFT, false);
   ObjectSetInteger(0, name, OBJPROP_STYLE, style == "DASHED" ? STYLE_DASH : STYLE_SOLID);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   AddDrawingLabel(JsonString(objectJson, "label"), time2, price2, InpAccent, index);
  }

void RenderHLine(const string objectJson, const int index)
  {
   double price = JsonNumber(objectJson, "price");
   if(price <= 0)
      return;
   color clr = DrawingColor(JsonString(objectJson, "color_type"));
   string name = StringFormat("%sHLINE_%d", g_drawPrefix, index);
   if(!ObjectCreate(0, name, OBJ_HLINE, 0, 0, price))
      return;
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DOT);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   AddDrawingLabel(JsonString(objectJson, "label"), iTime(_Symbol, PERIOD_CURRENT, 0), price, clr, index);
  }

void RenderFibo(const string objectJson, const int index)
  {
   datetime start = DrawingTime(objectJson, "time_swing_start");
   datetime end = DrawingTime(objectJson, "time_swing_end");
   double priceStart = JsonNumber(objectJson, "price_swing_start");
   double priceEnd = JsonNumber(objectJson, "price_swing_end");
   if(start <= 0 || end <= 0 || priceStart <= 0 || priceEnd <= 0 || start == end)
      return;
   string name = StringFormat("%sFIBO_%d", g_drawPrefix, index);
   if(!ObjectCreate(0, name, OBJ_FIBO, 0, start, priceStart, end, priceEnd))
      return;
   ObjectSetInteger(0, name, OBJPROP_COLOR, clrGoldenrod);
   ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   AddDrawingLabel(JsonString(objectJson, "label"), end, priceEnd, clrGoldenrod, index);
  }

void RenderProjection(const string objectJson, const int index)
  {
   datetime start = DrawingTime(objectJson, "time_start");
   datetime end = DrawingTime(objectJson, "time_end");
   if(start <= 0)
      start = iTime(_Symbol, PERIOD_CURRENT, 0);
   if(end <= start)
      end = start + PeriodSeconds(_Period) * 3;
   double entry = JsonNumber(objectJson, "entry");
   double stop = JsonNumber(objectJson, "sl");
   double target = JsonNumber(objectJson, "tp");
   if(entry <= 0 || stop <= 0 || target <= 0)
      return;
   if(!((stop < entry && entry < target) || (target < entry && entry < stop)))
      return;
   string riskName = StringFormat("%sRISK_%d", g_drawPrefix, index);
   string rewardName = StringFormat("%sREWARD_%d", g_drawPrefix, index);
   AddRectangle(riskName, start, entry, end, stop, clrCrimson);
   AddRectangle(rewardName, start, entry, end, target, clrLimeGreen);
   AddDrawingLabel("RISK", end, stop, clrCrimson, index);
   AddDrawingLabel("REWARD", end, target, clrLimeGreen, index + 10000);
  }

void RenderDrawingObject(const string objectJson, const int index)
  {
   string kind = JsonString(objectJson, "type");
   StringToUpper(kind);
   if(kind == "ZONE")
      RenderZone(objectJson, index);
   else if(kind == "TRENDLINE")
      RenderTrendline(objectJson, index);
   else if(kind == "HLINE")
      RenderHLine(objectJson, index);
   else if(kind == "FIBO")
      RenderFibo(objectJson, index);
   else if(kind == "TRADE_PROJECTION")
      RenderProjection(objectJson, index);
  }

int RenderChartDrawings(const string jsonResponse)
  {
   ClearChartDrawings();
   int arrayStart = FindArrayKey(jsonResponse, "chart_drawings");
   if(arrayStart < 0)
      return(0);
   int depth = 0;
   int objectStart = -1;
   int index = 0;
   bool inString = false;
   bool escaped = false;
   for(int position = arrayStart + 1; position < StringLen(jsonResponse); position++)
     {
      ushort ch = StringGetCharacter(jsonResponse, position);
      if(inString)
        {
         if(escaped)
            escaped = false;
         else if(ch == '\\')
            escaped = true;
         else if(ch == '"')
            inString = false;
         continue;
        }
      if(ch == '"')
        {
         inString = true;
         continue;
        }
      if(ch == '{')
        {
         if(depth == 0)
            objectStart = position;
         depth++;
        }
      else if(ch == '}')
        {
         depth--;
         if(depth == 0 && objectStart >= 0)
           {
            string objectJson = StringSubstr(jsonResponse, objectStart, position - objectStart + 1);
            RenderDrawingObject(objectJson, index);
            index++;
            objectStart = -1;
           }
        }
      else if(ch == ']' && depth == 0)
         break;
     }
   ChartRedraw(0);
   return(index);
  }

void ClearChartDrawings()
  {
   ObjectsDeleteAll(0, g_drawPrefix);
   if(ObjectFind(0, g_entry) >= 0) ObjectDelete(0, g_entry);
   if(ObjectFind(0, g_stop) >= 0) ObjectDelete(0, g_stop);
   if(ObjectFind(0, g_take) >= 0) ObjectDelete(0, g_take);
   ChartRedraw(0);
  }

string TimeframesJson(const string source)
  {
   string value = source;
   if(StringLen(value) == 0)
      value = "H4,H1,M15";
   StringReplace(value, " ", "");
   StringReplace(value, ",", "\",\"");
   return("\"" + value + "\"");
  }

void DrawLevel(const string name, const double price, const color clr, const string label)
  {
   if(price <= 0.0)
     {
      if(ObjectFind(0, name) >= 0)
         ObjectDelete(0, name);
      return;
     }
   if(ObjectFind(0, name) < 0)
      ObjectCreate(0, name, OBJ_HLINE, 0, 0, price);
   ObjectSetDouble(0, name, OBJPROP_PRICE, price);
   ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
   ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_SOLID);
   ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
   ObjectSetInteger(0, name, OBJPROP_BACK, false);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
   ObjectSetString(0, name, OBJPROP_TEXT, label + " " + DoubleToString(price, _Digits));
  }

//+------------------------------------------------------------------+
//| Minimal JSON reader for the local bridge response                |
//+------------------------------------------------------------------+
string JsonEscape(const string value)
  {
   string result = value;
   StringReplace(result, "\\", "\\\\");
   StringReplace(result, "\"", "\\\"");
   return(result);
  }

string JsonString(const string json, const string key)
  {
   string needle = "\"" + key + "\":";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return("");
   pos += StringLen(needle);
   while(pos < StringLen(json) && (StringGetCharacter(json, pos) == ' ' || StringGetCharacter(json, pos) == '\t'))
      pos++;
   if(pos >= StringLen(json) || StringGetCharacter(json, pos) != '"')
      return("");
   pos++;
   string result = "";
   bool escaped = false;
   while(pos < StringLen(json))
     {
      ushort ch = StringGetCharacter(json, pos);
      if(escaped)
        {
         if(ch == 'n') result += "\n";
         else if(ch == 'r') result += "\r";
         else if(ch == 't') result += "\t";
         else result += ShortToString(ch);
         escaped = false;
        }
      else if(ch == '\\')
         escaped = true;
      else if(ch == '"')
         break;
      else
         result += ShortToString(ch);
      pos++;
     }
   return(result);
  }

double JsonNumber(const string json, const string key)
  {
   string needle = "\"" + key + "\":";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return(0.0);
   pos += StringLen(needle);
   while(pos < StringLen(json) && (StringGetCharacter(json, pos) == ' ' || StringGetCharacter(json, pos) == '\t'))
      pos++;
   int start = pos;
   while(pos < StringLen(json))
     {
      ushort ch = StringGetCharacter(json, pos);
      if((ch >= '0' && ch <= '9') || ch == '-' || ch == '+' || ch == '.' || ch == 'e' || ch == 'E')
         pos++;
      else
         break;
     }
   if(pos <= start)
      return(0.0);
   return(StringToDouble(StringSubstr(json, start, pos - start)));
  }

bool JsonBool(const string json, const string key)
  {
   string needle = "\"" + key + "\":";
   int pos = StringFind(json, needle);
   if(pos < 0)
      return(false);
   pos += StringLen(needle);
   while(pos < StringLen(json) && (StringGetCharacter(json, pos) == ' ' || StringGetCharacter(json, pos) == '\t'))
      pos++;
   return(StringSubstr(json, pos, 4) == "true");
  }
//+------------------------------------------------------------------+

//+------------------------------------------------------------------+
//|                                      ExelynOfflineQuantAgent.mq5 |
//|  Offline 5-pillar quantitative trading agent for MetaTrader 5.   |
//|  No AI, API key, internet request, Python server, or DLL needed. |
//+------------------------------------------------------------------+
#property copyright "Exelyn Babu"
#property link      "https://github.com/EXELYN404/exelyn-babu"
#property version   "1.00"
#property description "Offline multi-confluence SMC/technical trading panel."

#include <Trade\Trade.mqh>

#define MAX_SWINGS  64
#define MAX_ZONES   24
#define MAX_SIGNALS 16
#define OFFLINE_PREFIX "EXELYN_OFFLINE_"
#define UI_PREFIX      "EXOFF_UI_"

input int    InpMagic          = 202699;       // CTrade magic number
input bool   InpAutoTrade      = false;        // Start in analysis-only mode
input bool   InpAutoScan       = false;        // Scan on each new candle
input double InpRiskPercent    = 1.0;          // Risk per trade (% balance)
input double InpMinRR          = 2.0;          // Minimum risk/reward
input int    InpMinScore       = 65;           // Minimum confluence score
input int    InpRSIPeriod      = 14;
input int    InpATRPeriod      = 14;
input int    InpSwingLeft      = 2;
input int    InpSwingRight     = 2;
input int    InpSwingLookback  = 160;
input int    InpZoneLookback   = 180;
input double InpChopBandwidth  = 2.0;          // Bollinger bandwidth chop threshold
input int    InpMaxSpread      = 50;           // Max spread in points
input color  InpPanelBg        = C'18,22,31';
input color  InpPanelFg        = clrWhite;
input color  InpAccent         = C'64,196,255';
input color  InpBullColor      = clrDodgerBlue;
input color  InpBearColor      = clrCrimson;
input color  InpFvgColor       = clrGold;
input color  InpRiskColor      = clrCrimson;
input color  InpRewardColor    = clrLimeGreen;

struct SwingPoint
  {
   int      shift;
   datetime time;
   double   price;
  };

struct ZoneInfo
  {
   bool     bullish;
   bool     fvg;
   double   top;
   double   bottom;
   datetime startTime;
   datetime endTime;
  };

struct StructureSignal
  {
   int      typeCode;   // 0=BOS, 1=CHoCH, 2=Sweep
   double   price;
   datetime time;
   int      shift;
   datetime startTime;
   double   startPrice;
  };

CTrade g_trade;

int g_ema20H4 = INVALID_HANDLE;
int g_ema50H4 = INVALID_HANDLE;
int g_ema200H4 = INVALID_HANDLE;
int g_ema20H1 = INVALID_HANDLE;
int g_ema50H1 = INVALID_HANDLE;
int g_ema200H1 = INVALID_HANDLE;
int g_bandsH4 = INVALID_HANDLE;
int g_bandsH1 = INVALID_HANDLE;
int g_rsiHandle = INVALID_HANDLE;
int g_atrHandle = INVALID_HANDLE;

MqlRates g_rates[];
int g_rateCount = 0;
SwingPoint g_swingHighs[];
SwingPoint g_swingLows[];
ZoneInfo g_zones[];
StructureSignal g_signals[];

string g_biasH4 = "CHOPPY_RANGING";
string g_biasH1 = "CHOPPY_RANGING";
string g_smcStatus = "NO SIGNAL";
string g_fvgStatus = "NO ACTIVE ZONE";
string g_decision = "HOLD";
string g_summary = "Belum ada analisis. Klik [ANALISA & GAMBAR].";
string g_status = "OFFLINE · SIAP";
int    g_score = 0;
int    g_p1 = 0;
int    g_p2 = 0;
int    g_p3 = 0;
int    g_p4 = 0;
int    g_p5 = 0;
double g_rsi = 0;
double g_atr = 0;
double g_entry = 0;
double g_sl = 0;
double g_tp = 0;
double g_rr = 0;
double g_lot = 0;
bool   g_autoTrade = false;
bool   g_autoScan = false;
bool   g_busy = false;
datetime g_lastBar = 0;
bool   g_trendValid = false;
int    g_trendDirection = 0;
datetime g_trendStartTime = 0;
datetime g_trendEndTime = 0;
double g_trendStartPrice = 0;
double g_trendEndPrice = 0;
double g_keySupport = 0;
double g_keyResistance = 0;
bool   g_fibValid = false;
datetime g_fibStartTime = 0;
datetime g_fibEndTime = 0;
double g_fibStartPrice = 0;
double g_fibEndPrice = 0;
double g_goldenLow = 0;
double g_goldenHigh = 0;

string g_uiBg = "EXOFF_UI_BG";
string g_uiTitle = "EXOFF_UI_TITLE";
string g_uiStatus = "EXOFF_UI_STATUS";
string g_uiRun = "EXOFF_UI_RUN";
string g_uiClear = "EXOFF_UI_CLEAR";
string g_uiMode = "EXOFF_UI_MODE";
string g_uiScan = "EXOFF_UI_SCAN";
string g_uiSummary = "EXOFF_UI_SUMMARY";

//+------------------------------------------------------------------+
int OnInit()
  {
   g_autoTrade = InpAutoTrade;
   g_autoScan = InpAutoScan;
   g_lastBar = 0;
   if(!CreateIndicatorHandles())
      return(INIT_FAILED);
   CreateUI();
   UpdateModeButton();
   UpdateScanButton();
   UpdatePanel();
   EventSetTimer(2);
   ChartRedraw(0);
   return(INIT_SUCCEEDED);
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   ClearDrawings();
   ObjectsDeleteAll(0, UI_PREFIX);
   ChartRedraw(0);
  }

void OnTimer()
  {
   if(!g_autoScan || g_busy)
      return;
   datetime current = iTime(_Symbol, PERIOD_CURRENT, 0);
   if(g_lastBar == 0)
      g_lastBar = current;
   else if(current != g_lastBar)
     {
      g_lastBar = current;
      RunAnalysis();
     }
  }

void OnChartEvent(const int id, const long &lparam, const double &dparam, const string &sparam)
  {
   if(id != CHARTEVENT_OBJECT_CLICK)
      return;
   if(sparam == g_uiRun)
     {
      ObjectSetInteger(0, g_uiRun, OBJPROP_STATE, false);
      RunAnalysis();
      ChartRedraw(0);
     }
   else if(sparam == g_uiClear)
     {
      ObjectSetInteger(0, g_uiClear, OBJPROP_STATE, false);
      ClearDrawings();
      ChartRedraw(0);
     }
   else if(sparam == g_uiMode)
     {
      ObjectSetInteger(0, g_uiMode, OBJPROP_STATE, false);
      g_autoTrade = !g_autoTrade;
      UpdateModeButton();
      ChartRedraw(0);
     }
   else if(sparam == g_uiScan)
     {
      ObjectSetInteger(0, g_uiScan, OBJPROP_STATE, false);
      g_autoScan = !g_autoScan;
      g_lastBar = g_autoScan ? iTime(_Symbol, PERIOD_CURRENT, 0) : 0;
      UpdateScanButton();
      ChartRedraw(0);
     }
  }

//+------------------------------------------------------------------+
bool CreateIndicatorHandles()
  {
   g_ema20H4 = iMA(_Symbol, PERIOD_H4, 20, 0, MODE_EMA, PRICE_CLOSE);
   g_ema50H4 = iMA(_Symbol, PERIOD_H4, 50, 0, MODE_EMA, PRICE_CLOSE);
   g_ema200H4 = iMA(_Symbol, PERIOD_H4, 200, 0, MODE_EMA, PRICE_CLOSE);
   g_ema20H1 = iMA(_Symbol, PERIOD_H1, 20, 0, MODE_EMA, PRICE_CLOSE);
   g_ema50H1 = iMA(_Symbol, PERIOD_H1, 50, 0, MODE_EMA, PRICE_CLOSE);
   g_ema200H1 = iMA(_Symbol, PERIOD_H1, 200, 0, MODE_EMA, PRICE_CLOSE);
   g_bandsH4 = iBands(_Symbol, PERIOD_H4, 20, 0, 2.0, PRICE_CLOSE);
   g_bandsH1 = iBands(_Symbol, PERIOD_H1, 20, 0, 2.0, PRICE_CLOSE);
   g_rsiHandle = iRSI(_Symbol, PERIOD_CURRENT, InpRSIPeriod, PRICE_CLOSE);
   g_atrHandle = iATR(_Symbol, PERIOD_CURRENT, InpATRPeriod);
   if(g_ema20H4 == INVALID_HANDLE || g_ema50H4 == INVALID_HANDLE || g_ema200H4 == INVALID_HANDLE ||
      g_ema20H1 == INVALID_HANDLE || g_ema50H1 == INVALID_HANDLE || g_ema200H1 == INVALID_HANDLE ||
      g_bandsH4 == INVALID_HANDLE || g_bandsH1 == INVALID_HANDLE ||
      g_rsiHandle == INVALID_HANDLE || g_atrHandle == INVALID_HANDLE)
     {
      Print("Exelyn Offline: gagal membuat indikator. Pastikan history H4/H1 cukup.");
      return(false);
     }
   return(true);
  }

double BufferValue(const int handle, const int buffer, const int shift)
  {
   double values[];
   ArraySetAsSeries(values, true);
   int copied = CopyBuffer(handle, buffer, 0, shift + 1, values);
   if(copied <= shift)
      return(0.0);
   return(values[shift]);
  }

bool LoadCoreData()
  {
   ArraySetAsSeries(g_rates, true);
   g_rateCount = CopyRates(_Symbol, PERIOD_CURRENT, 0, (int)MathMax(InpSwingLookback + InpSwingLeft + 20, InpZoneLookback + 10), g_rates);
   if(g_rateCount < 30)
      return(false);
   g_rsi = BufferValue(g_rsiHandle, 0, 0);
   g_atr = BufferValue(g_atrHandle, 0, 0);
   return(true);
  }

//+------------------------------------------------------------------+
string ClassifyBias(const ENUM_TIMEFRAMES timeframe, const int h20, const int h50, const int h200, const int hBands)
  {
   double close = iClose(_Symbol, timeframe, 0);
   double ema20 = BufferValue(h20, 0, 0);
   double ema50 = BufferValue(h50, 0, 0);
   double ema200 = BufferValue(h200, 0, 0);
   double middle = BufferValue(hBands, 0, 0);
   double upper = BufferValue(hBands, 1, 0);
   double lower = BufferValue(hBands, 2, 0);
   double bandwidth = middle > 0 ? ((upper - lower) / middle) * 100.0 : 0.0;
   if(close <= 0 || ema20 <= 0 || ema50 <= 0 || ema200 <= 0)
      return("CHOPPY_RANGING");
   if(bandwidth > 0 && bandwidth < InpChopBandwidth)
      return("CHOPPY_RANGING");
   if(ema20 > ema50 && ema50 > ema200 && close > ema20)
      return("STRONG_BULLISH");
   if(ema20 < ema50 && ema50 < ema200 && close < ema20)
      return("STRONG_BEARISH");
   return("CHOPPY_RANGING");
  }

void AnalyzePillar1()
  {
   g_biasH4 = ClassifyBias(PERIOD_H4, g_ema20H4, g_ema50H4, g_ema200H4, g_bandsH4);
   g_biasH1 = ClassifyBias(PERIOD_H1, g_ema20H1, g_ema50H1, g_ema200H1, g_bandsH1);
   g_p1 = 0;
   if(g_biasH4 == "STRONG_BULLISH" || g_biasH4 == "STRONG_BEARISH")
      g_p1 += 10;
   if(g_biasH1 == "STRONG_BULLISH" || g_biasH1 == "STRONG_BEARISH")
      g_p1 += 10;
   if(g_biasH4 != g_biasH1)
      g_p1 = (int)MathMax(0, g_p1 - 5);
   g_p1 = (int)MathMin(20, g_p1);
  }

//+------------------------------------------------------------------+
bool IsSwingHigh(const int shift)
  {
   for(int i = 1; i <= InpSwingLeft; i++)
      if(g_rates[shift + i].high >= g_rates[shift].high)
         return(false);
   for(int i = 1; i <= InpSwingRight; i++)
      if(g_rates[shift - i].high >= g_rates[shift].high)
         return(false);
   return(true);
  }

bool IsSwingLow(const int shift)
  {
   for(int i = 1; i <= InpSwingLeft; i++)
      if(g_rates[shift + i].low <= g_rates[shift].low)
         return(false);
   for(int i = 1; i <= InpSwingRight; i++)
      if(g_rates[shift - i].low <= g_rates[shift].low)
         return(false);
   return(true);
  }

void AddSwingHigh(const int shift)
  {
   if(ArraySize(g_swingHighs) >= MAX_SWINGS)
      return;
   int index = ArraySize(g_swingHighs);
   ArrayResize(g_swingHighs, index + 1);
   g_swingHighs[index].shift = shift;
   g_swingHighs[index].time = g_rates[shift].time;
   g_swingHighs[index].price = g_rates[shift].high;
  }

void AddSwingLow(const int shift)
  {
   if(ArraySize(g_swingLows) >= MAX_SWINGS)
      return;
   int index = ArraySize(g_swingLows);
   ArrayResize(g_swingLows, index + 1);
   g_swingLows[index].shift = shift;
   g_swingLows[index].time = g_rates[shift].time;
   g_swingLows[index].price = g_rates[shift].low;
  }

void DetectSwings()
  {
   ArrayResize(g_swingHighs, 0);
   ArrayResize(g_swingLows, 0);
   int start = InpSwingRight + 1;
   int end = (int)MathMin(g_rateCount - InpSwingLeft - 1, InpSwingLookback);
   for(int shift = start; shift < end; shift++)
     {
      if(IsSwingHigh(shift))
         AddSwingHigh(shift);
      if(IsSwingLow(shift))
         AddSwingLow(shift);
     }
  }

double LatestSwingHigh(const int index = 0)
  {
   if(ArraySize(g_swingHighs) <= index)
      return(0.0);
   return(g_swingHighs[index].price);
  }

double LatestSwingLow(const int index = 0)
  {
   if(ArraySize(g_swingLows) <= index)
      return(0.0);
   return(g_swingLows[index].price);
  }

void AddSignal(const int typeCode, const double price, const datetime time, const int shift, const datetime startTime, const double startPrice)
  {
   if(ArraySize(g_signals) >= MAX_SIGNALS)
      return;
   int index = ArraySize(g_signals);
   ArrayResize(g_signals, index + 1);
   g_signals[index].typeCode = typeCode;
   g_signals[index].price = price;
   g_signals[index].time = time;
   g_signals[index].shift = shift;
   g_signals[index].startTime = startTime;
   g_signals[index].startPrice = startPrice;
  }

void AnalyzePillar2()
  {
   g_p2 = 0;
   g_smcStatus = "NO SIGNAL";
   ArrayResize(g_signals, 0);
   double close = g_rates[0].close;
   double lastHigh = LatestSwingHigh();
   double lastLow = LatestSwingLow();
   datetime highTime = ArraySize(g_swingHighs) > 0 ? g_swingHighs[0].time : 0;
   datetime lowTime = ArraySize(g_swingLows) > 0 ? g_swingLows[0].time : 0;
   bool bullish = (g_biasH4 == "STRONG_BULLISH" && g_biasH1 == "STRONG_BULLISH");
   bool bearish = (g_biasH4 == "STRONG_BEARISH" && g_biasH1 == "STRONG_BEARISH");
   if(lastHigh > 0 && close > lastHigh)
     {
      int typeCode = bullish ? 0 : 1;
      AddSignal(typeCode, lastHigh, g_rates[0].time, 0, highTime, lastHigh);
     }
   if(lastLow > 0 && close < lastLow)
     {
      int typeCode = bearish ? 0 : 1;
      AddSignal(typeCode, lastLow, g_rates[0].time, 0, lowTime, lastLow);
     }
   if(lastHigh > 0 && g_rates[0].high > lastHigh && close < lastHigh)
      AddSignal(2, lastHigh, g_rates[0].time, 0, highTime, lastHigh);
   if(lastLow > 0 && g_rates[0].low < lastLow && close > lastLow)
      AddSignal(2, lastLow, g_rates[0].time, 0, lowTime, lastLow);
   bool hasBos = false;
   bool hasChoch = false;
   bool hasSweep = false;
   for(int i = 0; i < ArraySize(g_signals); i++)
     {
      if(g_signals[i].typeCode == 0)
         hasBos = true;
      else if(g_signals[i].typeCode == 1)
         hasChoch = true;
      else if(g_signals[i].typeCode == 2)
         hasSweep = true;
     }
   if(hasBos)
      g_p2 += 10;
   if(hasChoch)
      g_p2 += 8;
   if(hasSweep)
      g_p2 += 6;
   g_p2 = (int)MathMin(20, g_p2);
   if(hasBos && hasSweep)
      g_smcStatus = "BOS + LIQUIDITY SWEEP";
   else if(hasBos)
      g_smcStatus = "BOS";
   else if(hasChoch && hasSweep)
      g_smcStatus = "CHoCH + SWEEP";
   else if(hasChoch)
      g_smcStatus = "CHoCH";
   else if(hasSweep)
      g_smcStatus = "LIQUIDITY SWEEP";
  }

//+------------------------------------------------------------------+
void AddZone(const bool bullish, const bool fvg, const double top, const double bottom, const datetime startTime, const datetime endTime)
  {
   if(ArraySize(g_zones) >= MAX_ZONES || top <= 0 || bottom <= 0)
      return;
   int index = ArraySize(g_zones);
   ArrayResize(g_zones, index + 1);
   g_zones[index].bullish = bullish;
   g_zones[index].fvg = fvg;
   g_zones[index].top = MathMax(top, bottom);
   g_zones[index].bottom = MathMin(top, bottom);
   g_zones[index].startTime = startTime;
   g_zones[index].endTime = endTime;
  }

void AnalyzePillar3()
  {
   ArrayResize(g_zones, 0);
   g_p3 = 0;
   int fvgCount = 0;
   int obCount = 0;
   double atr = g_atr > 0 ? g_atr : MathAbs(g_rates[0].high - g_rates[0].low);
   int scanEnd = (int)MathMin(g_rateCount - 2, InpZoneLookback);
   for(int i = 1; i < scanEnd; i++)
     {
      if(g_rates[i].low > g_rates[i + 2].high)
        {
         double top = g_rates[i].low;
         double bottom = g_rates[i + 2].high;
         bool mitigated = false;
         for(int j = 0; j < i; j++)
            if(g_rates[j].low <= bottom)
              {
               mitigated = true;
               break;
              }
         if(!mitigated)
           {
            AddZone(true, true, top, bottom, g_rates[i + 2].time, g_rates[0].time + PeriodSeconds(_Period) * 4);
            fvgCount++;
           }
        }
      if(g_rates[i].high < g_rates[i + 2].low)
        {
         double top = g_rates[i + 2].low;
         double bottom = g_rates[i].high;
         bool mitigated = false;
         for(int j = 0; j < i; j++)
            if(g_rates[j].high >= top)
              {
               mitigated = true;
               break;
              }
         if(!mitigated)
           {
            AddZone(false, true, top, bottom, g_rates[i + 2].time, g_rates[0].time + PeriodSeconds(_Period) * 4);
            fvgCount++;
           }
        }
      double body = MathAbs(g_rates[i].close - g_rates[i].open);
      if(g_rates[i].close > g_rates[i].open && body > atr * 1.2)
        {
         for(int j = i + 1; j < (int)MathMin(i + 8, g_rateCount); j++)
            if(g_rates[j].close < g_rates[j].open)
              {
               AddZone(true, false, g_rates[j].high, g_rates[j].low, g_rates[j].time, g_rates[0].time + PeriodSeconds(_Period) * 4);
               obCount++;
               break;
              }
        }
      if(g_rates[i].close < g_rates[i].open && body > atr * 1.2)
        {
         for(int j = i + 1; j < (int)MathMin(i + 8, g_rateCount); j++)
            if(g_rates[j].close > g_rates[j].open)
              {
               AddZone(false, false, g_rates[j].high, g_rates[j].low, g_rates[j].time, g_rates[0].time + PeriodSeconds(_Period) * 4);
               obCount++;
               break;
              }
        }
     }
   double price = g_rates[0].close;
   int near = 0;
   for(int i = 0; i < ArraySize(g_zones); i++)
     {
      if(price >= g_zones[i].bottom - atr * 1.5 && price <= g_zones[i].top + atr * 1.5)
         near++;
     }
   g_p3 = (int)MathMin(20, near * 5);
   g_fvgStatus = StringFormat("FVG %d · OB %d", fvgCount, obCount);
  }

//+------------------------------------------------------------------+
bool ValidateTrendline(const datetime olderTime, const double olderPrice, const datetime newerTime, const double newerPrice)
  {
   int olderShift = iBarShift(_Symbol, PERIOD_CURRENT, olderTime, false);
   int newerShift = iBarShift(_Symbol, PERIOD_CURRENT, newerTime, false);
   if(olderShift < 0 || newerShift < 0 || olderShift <= newerShift || olderShift >= g_rateCount)
      return(false);
   for(int shift = newerShift + 1; shift < olderShift; shift++)
     {
      double ratio = (double)(shift - newerShift) / (double)(olderShift - newerShift);
      double line = newerPrice + (olderPrice - newerPrice) * ratio;
      double bodyLow = MathMin(g_rates[shift].open, g_rates[shift].close);
      double bodyHigh = MathMax(g_rates[shift].open, g_rates[shift].close);
      if(line >= bodyLow && line <= bodyHigh)
         return(false);
     }
   return(true);
  }

void BuildAutoTrendline()
  {
   g_trendValid = false;
   g_trendDirection = 0;
   for(int i = 0; i < ArraySize(g_swingLows) - 1; i++)
      for(int j = i + 1; j < ArraySize(g_swingLows); j++)
         if(g_swingLows[j].price < g_swingLows[i].price &&
            ValidateTrendline(g_swingLows[j].time, g_swingLows[j].price, g_swingLows[i].time, g_swingLows[i].price))
           {
            g_trendValid = true;
            g_trendDirection = 1;
            g_trendStartTime = g_swingLows[j].time;
            g_trendStartPrice = g_swingLows[j].price;
            g_trendEndTime = g_swingLows[i].time;
            g_trendEndPrice = g_swingLows[i].price;
            return;
           }
   for(int i = 0; i < ArraySize(g_swingHighs) - 1; i++)
      for(int j = i + 1; j < ArraySize(g_swingHighs); j++)
         if(g_swingHighs[j].price > g_swingHighs[i].price &&
            ValidateTrendline(g_swingHighs[j].time, g_swingHighs[j].price, g_swingHighs[i].time, g_swingHighs[i].price))
           {
            g_trendValid = true;
            g_trendDirection = -1;
            g_trendStartTime = g_swingHighs[j].time;
            g_trendStartPrice = g_swingHighs[j].price;
            g_trendEndTime = g_swingHighs[i].time;
            g_trendEndPrice = g_swingHighs[i].price;
            return;
           }
  }

void FindKeyLevels()
  {
   g_keySupport = 0;
   g_keyResistance = 0;
   double tolerance = (g_atr > 0 ? g_atr : MathAbs(g_rates[0].high - g_rates[0].low)) * 0.35;
   if(tolerance <= 0)
      return;
   double price = g_rates[0].close;
   double supportDistance = DBL_MAX;
   double resistanceDistance = DBL_MAX;
   for(int i = 0; i < ArraySize(g_swingLows); i++)
     {
      int touches = 1;
      for(int j = 0; j < ArraySize(g_swingLows); j++)
         if(j != i && MathAbs(g_swingLows[j].price - g_swingLows[i].price) <= tolerance)
            touches++;
      if(touches >= 2 && g_swingLows[i].price < price)
        {
         double distance = price - g_swingLows[i].price;
         if(distance < supportDistance)
           {
            supportDistance = distance;
            g_keySupport = g_swingLows[i].price;
           }
        }
     }
   for(int i = 0; i < ArraySize(g_swingHighs); i++)
     {
      int touches = 1;
      for(int j = 0; j < ArraySize(g_swingHighs); j++)
         if(j != i && MathAbs(g_swingHighs[j].price - g_swingHighs[i].price) <= tolerance)
            touches++;
      if(touches >= 2 && g_swingHighs[i].price > price)
        {
         double distance = g_swingHighs[i].price - price;
         if(distance < resistanceDistance)
           {
            resistanceDistance = distance;
            g_keyResistance = g_swingHighs[i].price;
           }
        }
     }
  }

void BuildFibonacci()
  {
   g_fibValid = false;
   g_goldenLow = 0;
   g_goldenHigh = 0;
   if(g_trendDirection > 0 && ArraySize(g_swingLows) > 0 && ArraySize(g_swingHighs) > 0)
     {
      double low = g_swingLows[0].price;
      double high = g_swingHighs[0].price;
      if(high <= low)
         return;
      g_fibStartTime = g_swingLows[0].time;
      g_fibStartPrice = low;
      g_fibEndTime = g_swingHighs[0].time;
      g_fibEndPrice = high;
      double range = high - low;
      g_goldenHigh = high - range * 0.50;
      g_goldenLow = high - range * 0.618;
      g_fibValid = true;
     }
   else if(g_trendDirection < 0 && ArraySize(g_swingLows) > 0 && ArraySize(g_swingHighs) > 0)
     {
      double high = g_swingHighs[0].price;
      double low = g_swingLows[0].price;
      if(high <= low)
         return;
      g_fibStartTime = g_swingHighs[0].time;
      g_fibStartPrice = high;
      g_fibEndTime = g_swingLows[0].time;
      g_fibEndPrice = low;
      double range = high - low;
      g_goldenLow = low + range * 0.50;
      g_goldenHigh = low + range * 0.618;
      g_fibValid = true;
     }
  }

void AnalyzePillar4()
  {
   BuildAutoTrendline();
   FindKeyLevels();
   BuildFibonacci();
   g_p4 = 0;
   if(g_trendValid)
      g_p4 += 6;
   if(g_keySupport > 0 || g_keyResistance > 0)
      g_p4 += 7;
   if(g_fibValid)
     {
      double close = g_rates[0].close;
      if(close >= g_goldenLow && close <= g_goldenHigh)
         g_p4 += 7;
      else
         g_p4 += 3;
     }
   g_p4 = (int)MathMin(20, g_p4);
  }

//+------------------------------------------------------------------+
void AnalyzePillar5()
  {
   g_p5 = 0;
   if(g_rsi > 0 && g_rsi < 72)
      g_p5 += 7;
   if(g_atr > 0)
      g_p5 += 7;
   if(g_rr >= InpMinRR && g_lot > 0)
      g_p5 += 6;
   g_p5 = (int)MathMin(20, g_p5);
  }

double CalculateLot(const double entry, const double stop)
  {
   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double tickValue = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double tickSize = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   double volumeStep = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   double volumeMin = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double volumeMax = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   if(balance <= 0 || tickValue <= 0 || tickSize <= 0 || volumeStep <= 0 || entry <= stop)
      return(0.0);
   double riskAmount = balance * MathMax(0.01, InpRiskPercent) / 100.0;
   double lossPerLot = ((entry - stop) / tickSize) * tickValue;
   if(lossPerLot <= 0)
      return(0.0);
   double lot = MathFloor((riskAmount / lossPerLot) / volumeStep + 1e-9) * volumeStep;
   lot = MathMin(lot, volumeMax);
   if(lot < volumeMin)
      return(0.0);
   return(NormalizeDouble(lot, 8));
  }

void BuildTradePlan()
  {
   g_entry = 0;
   g_sl = 0;
   g_tp = 0;
   g_rr = 0;
   g_lot = 0;
   g_decision = "HOLD";
   int baseScore = (int)MathMin(100, g_p1 + g_p2 + g_p3 + g_p4 + g_p5);
   if(baseScore >= InpMinScore && g_biasH4 == "STRONG_BULLISH" && g_biasH1 == "STRONG_BULLISH" && g_rsi < 72)
      g_decision = "BUY";
   else if(baseScore >= InpMinScore && g_biasH4 == "STRONG_BEARISH" && g_biasH1 == "STRONG_BEARISH" && g_rsi > 28)
      g_decision = "SELL";
   if(g_decision == "HOLD")
      return;
   double atr = g_atr > 0 ? g_atr : MathAbs(g_rates[0].high - g_rates[0].low);
   if(g_decision == "BUY")
     {
      g_entry = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      double structure = LatestSwingLow() > 0 ? LatestSwingLow() - atr * 0.2 : g_entry - atr * 1.5;
      g_sl = MathMin(g_entry - atr * 1.5, structure);
      g_tp = g_entry + (g_entry - g_sl) * InpMinRR;
     }
   else
     {
      g_entry = SymbolInfoDouble(_Symbol, SYMBOL_BID);
      double structure = LatestSwingHigh() > 0 ? LatestSwingHigh() + atr * 0.2 : g_entry + atr * 1.5;
      g_sl = MathMax(g_entry + atr * 1.5, structure);
      g_tp = g_entry - (g_sl - g_entry) * InpMinRR;
     }
   if(g_sl <= 0 || g_tp <= 0 || (g_decision == "BUY" && !(g_sl < g_entry && g_entry < g_tp)) ||
      (g_decision == "SELL" && !(g_tp < g_entry && g_entry < g_sl)))
     {
      g_decision = "HOLD";
      g_entry = 0;
      g_sl = 0;
      g_tp = 0;
      return;
     }
   g_rr = MathAbs(g_tp - g_entry) / MathAbs(g_entry - g_sl);
   g_lot = g_decision == "BUY" ? CalculateLot(g_entry, g_sl) : CalculateLot(g_sl, g_entry);
   if(g_lot <= 0 || g_rr < InpMinRR)
      g_decision = "HOLD";
  }

void BuildSummary()
  {
   string rrText = g_rr > 0 ? "1:" + DoubleToString(g_rr, 2) : "—";
   string lotText = g_lot > 0 ? DoubleToString(g_lot, 2) : "—";
   g_summary = StringFormat("SKOR KONFLUENSI: %d/100\nBias H4: %s\nBias H1: %s\nSMC/FVG: %s · %s\nR:R: %s\nLot: %s\nKeputusan: %s",
                            g_score, g_biasH4, g_biasH1, g_smcStatus, g_fvgStatus, rrText, lotText, g_decision);
  }

void RunAnalysis()
  {
   if(g_busy)
      return;
   g_busy = true;
   g_status = "MENGANALISIS 5 PILAR...";
   UpdatePanel();
   ChartRedraw(0);
   if(!LoadCoreData())
     {
      g_summary = "Data candle belum cukup. Tunggu history MT5 termuat.";
      g_status = "DATA BELUM CUKUP";
      g_busy = false;
      UpdatePanel();
      ChartRedraw(0);
      return;
     }
   DetectSwings();
   AnalyzePillar1();
   AnalyzePillar2();
   AnalyzePillar3();
   AnalyzePillar4();
   AnalyzePillar5();
   BuildTradePlan();
   AnalyzePillar5();
   g_score = (int)MathMin(100, g_p1 + g_p2 + g_p3 + g_p4 + g_p5);
   BuildSummary();
   RenderAll();
   if(g_autoTrade && g_decision != "HOLD")
      ExecutePlan();
   g_status = "OFFLINE · " + g_decision;
   g_busy = false;
   UpdatePanel();
   ChartRedraw(0);
  }

//+------------------------------------------------------------------+
void ExecutePlan()
  {
   if(!g_autoTrade || g_decision == "HOLD" || g_lot <= 0)
      return;
   if((int)SymbolInfoInteger(_Symbol, SYMBOL_SPREAD) > InpMaxSpread)
     {
      g_status = "AUTO-TRADE DIBLOKIR: SPREAD";
      return;
     }
   g_trade.SetExpertMagicNumber((ulong)InpMagic);
   g_trade.SetDeviationInPoints(20);
   bool sent = false;
   if(g_decision == "BUY")
      sent = g_trade.Buy(g_lot, _Symbol, 0.0, g_sl, g_tp, "Exelyn offline quant");
   else if(g_decision == "SELL")
      sent = g_trade.Sell(g_lot, _Symbol, 0.0, g_sl, g_tp, "Exelyn offline quant");
   if(sent && g_trade.ResultRetcode() == TRADE_RETCODE_DONE)
      g_status = "AUTO-TRADE EXECUTED · " + g_decision;
   else
      g_status = "AUTO-TRADE GAGAL · " + IntegerToString((long)g_trade.ResultRetcode());
  }

//+------------------------------------------------------------------+
void ClearDrawings()
  {
   ObjectsDeleteAll(0, OFFLINE_PREFIX);
   ChartRedraw(0);
  }

void AddRectangle(const string name, const datetime start, const double first, const datetime end, const double second, const color clr)
  {
   if(ObjectCreate(0, name, OBJ_RECTANGLE, 0, start, MathMax(first, second), end, MathMin(first, second)))
     {
      ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
      ObjectSetInteger(0, name, OBJPROP_FILL, true);
      ObjectSetInteger(0, name, OBJPROP_BACK, true);
      ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, clr);
      ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
     }
  }

void AddLabel(const string name, const string text, const datetime time, const double price, const color clr)
  {
   if(StringLen(text) == 0)
      return;
   if(ObjectCreate(0, name, OBJ_TEXT, 0, time, price))
     {
      ObjectSetString(0, name, OBJPROP_TEXT, text);
      ObjectSetInteger(0, name, OBJPROP_COLOR, clr);
      ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
      ObjectSetString(0, name, OBJPROP_FONT, "Arial");
      ObjectSetInteger(0, name, OBJPROP_ANCHOR, ANCHOR_LEFT);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
      ObjectSetInteger(0, name, OBJPROP_BACK, false);
     }
  }

string SignalTypeName(const int typeCode)
  {
   if(typeCode == 0)
      return("BOS");
   if(typeCode == 1)
      return("CHoCH");
   return("Sweep");
  }

string ZoneLabel(const int index)
  {
   if(g_zones[index].fvg)
      return(g_zones[index].bullish ? "Bullish FVG" : "Bearish FVG");
   return(g_zones[index].bullish ? "Bullish Order Block" : "Bearish Order Block");
  }

void RenderZones()
  {
   for(int i = 0; i < ArraySize(g_zones); i++)
     {
      color clr = g_zones[i].fvg ? InpFvgColor : (g_zones[i].bullish ? InpBullColor : InpBearColor);
      string name = StringFormat("%sZONE_%d", OFFLINE_PREFIX, i);
      AddRectangle(name, g_zones[i].startTime, g_zones[i].top, g_zones[i].endTime, g_zones[i].bottom, clr);
      AddLabel(name + "_LABEL", ZoneLabel(i), g_zones[i].endTime, g_zones[i].top, clr);
     }
  }

void RenderSignals()
  {
   for(int i = 0; i < ArraySize(g_signals); i++)
     {
      datetime start = g_signals[i].startTime > 0 ? g_signals[i].startTime : iTime(_Symbol, PERIOD_CURRENT, 5);
      string name = StringFormat("%sSIGNAL_%d", OFFLINE_PREFIX, i);
      if(ObjectCreate(0, name, OBJ_TREND, 0, start, g_signals[i].startPrice > 0 ? g_signals[i].startPrice : g_signals[i].price, g_signals[i].time, g_signals[i].price))
        {
         ObjectSetInteger(0, name, OBJPROP_COLOR, g_signals[i].typeCode == 2 ? InpFvgColor : InpAccent);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
         ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
         ObjectSetInteger(0, name, OBJPROP_RAY_LEFT, false);
         ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
        }
      AddLabel(name + "_LABEL", SignalTypeName(g_signals[i].typeCode), g_signals[i].time, g_signals[i].price, InpAccent);
     }
  }

void RenderTrendline()
  {
   if(!g_trendValid)
      return;
   string name = OFFLINE_PREFIX + "AUTO_TRENDLINE";
   if(ObjectCreate(0, name, OBJ_TREND, 0, g_trendStartTime, g_trendStartPrice, g_trendEndTime, g_trendEndPrice))
     {
      ObjectSetInteger(0, name, OBJPROP_COLOR, g_trendDirection > 0 ? InpBullColor : InpBearColor);
      ObjectSetInteger(0, name, OBJPROP_WIDTH, 2);
      ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
      ObjectSetInteger(0, name, OBJPROP_RAY_LEFT, false);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
     }
   AddLabel(name + "_LABEL", g_trendDirection > 0 ? "AUTO TRENDLINE" : "AUTO TRENDLINE", g_trendEndTime, g_trendEndPrice, InpAccent);
  }

void RenderKeyLevels()
  {
   if(g_keySupport > 0)
     {
      string name = OFFLINE_PREFIX + "SUPPORT";
      if(ObjectCreate(0, name, OBJ_HLINE, 0, 0, g_keySupport))
        {
         ObjectSetInteger(0, name, OBJPROP_COLOR, InpBullColor);
         ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DASH);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
         ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
        }
      AddLabel(name + "_LABEL", "SUPPORT", iTime(_Symbol, PERIOD_CURRENT, 0), g_keySupport, InpBullColor);
     }
   if(g_keyResistance > 0)
     {
      string name = OFFLINE_PREFIX + "RESISTANCE";
      if(ObjectCreate(0, name, OBJ_HLINE, 0, 0, g_keyResistance))
        {
         ObjectSetInteger(0, name, OBJPROP_COLOR, InpBearColor);
         ObjectSetInteger(0, name, OBJPROP_STYLE, STYLE_DASH);
         ObjectSetInteger(0, name, OBJPROP_WIDTH, 1);
         ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
        }
      AddLabel(name + "_LABEL", "RESISTANCE", iTime(_Symbol, PERIOD_CURRENT, 0), g_keyResistance, InpBearColor);
     }
  }

void RenderFibonacci()
  {
   if(!g_fibValid)
      return;
   string name = OFFLINE_PREFIX + "FIBONACCI";
   if(ObjectCreate(0, name, OBJ_FIBO, 0, g_fibStartTime, g_fibStartPrice, g_fibEndTime, g_fibEndPrice))
     {
      ObjectSetInteger(0, name, OBJPROP_COLOR, InpFvgColor);
      ObjectSetInteger(0, name, OBJPROP_RAY_RIGHT, false);
      ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
     }
   AddLabel(name + "_LABEL", "FIBONACCI", g_fibEndTime, g_fibEndPrice, InpFvgColor);
  }

void RenderProjection()
  {
   if(g_decision == "HOLD" || g_entry <= 0 || g_sl <= 0 || g_tp <= 0)
      return;
   datetime start = iTime(_Symbol, PERIOD_CURRENT, 20);
   datetime end = iTime(_Symbol, PERIOD_CURRENT, 0) + PeriodSeconds(_Period) * 5;
   string riskName = OFFLINE_PREFIX + "RISK_BOX";
   string rewardName = OFFLINE_PREFIX + "REWARD_BOX";
   AddRectangle(riskName, start, g_entry, end, g_sl, InpRiskColor);
   AddRectangle(rewardName, start, g_entry, end, g_tp, InpRewardColor);
   AddLabel(riskName + "_LABEL", "RISK", end, g_sl, InpRiskColor);
   AddLabel(rewardName + "_LABEL", "REWARD", end, g_tp, InpRewardColor);
  }

void RenderAll()
  {
   ClearDrawings();
   RenderZones();
   RenderSignals();
   RenderTrendline();
   RenderKeyLevels();
   RenderFibonacci();
   RenderProjection();
   ChartRedraw(0);
  }

//+------------------------------------------------------------------+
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

void CreateButton(const string name, const string text, const int x, const int y, const int width, const int height, const color bg)
  {
   ObjectCreate(0, name, OBJ_BUTTON, 0, 0, 0);
   ObjectSetInteger(0, name, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, name, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, name, OBJPROP_YDISTANCE, y);
   ObjectSetInteger(0, name, OBJPROP_XSIZE, width);
   ObjectSetInteger(0, name, OBJPROP_YSIZE, height);
   ObjectSetInteger(0, name, OBJPROP_BGCOLOR, bg);
   ObjectSetInteger(0, name, OBJPROP_COLOR, InpPanelFg);
   ObjectSetInteger(0, name, OBJPROP_BORDER_COLOR, C'42,50,65');
   ObjectSetInteger(0, name, OBJPROP_FONTSIZE, 8);
   ObjectSetString(0, name, OBJPROP_FONT, "Arial Bold");
   ObjectSetString(0, name, OBJPROP_TEXT, text);
   ObjectSetInteger(0, name, OBJPROP_SELECTABLE, false);
  }

void CreateUI()
  {
   ObjectCreate(0, g_uiBg, OBJ_RECTANGLE_LABEL, 0, 0, 0);
   ObjectSetInteger(0, g_uiBg, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, g_uiBg, OBJPROP_XDISTANCE, 12);
   ObjectSetInteger(0, g_uiBg, OBJPROP_YDISTANCE, 22);
   ObjectSetInteger(0, g_uiBg, OBJPROP_XSIZE, 390);
   ObjectSetInteger(0, g_uiBg, OBJPROP_YSIZE, 350);
   ObjectSetInteger(0, g_uiBg, OBJPROP_BGCOLOR, InpPanelBg);
   ObjectSetInteger(0, g_uiBg, OBJPROP_BORDER_TYPE, BORDER_FLAT);
   ObjectSetInteger(0, g_uiBg, OBJPROP_BORDER_COLOR, InpAccent);
   ObjectSetInteger(0, g_uiBg, OBJPROP_BACK, false);
   ObjectSetInteger(0, g_uiBg, OBJPROP_SELECTABLE, false);
   CreateLabel(g_uiTitle, "EXELYN · OFFLINE QUANT AGENT", 24, 32, InpAccent, 10, true);
   CreateLabel(g_uiStatus, "OFFLINE · SIAP", 24, 54, InpPanelFg, 8, false);
   CreateButton(g_uiRun, "ANALISA & GAMBAR", 24, 82, 170, 26, InpAccent);
   CreateButton(g_uiClear, "HAPUS GAMBAR", 204, 82, 170, 26, C'42,50,65');
   CreateButton(g_uiMode, "MODE: ANALISIS ONLY", 24, 114, 170, 26, C'42,50,65');
   CreateButton(g_uiScan, "AUTO-SCAN CANDLE: OFF", 204, 114, 170, 26, C'42,50,65');
   ObjectCreate(0, g_uiSummary, OBJ_EDIT, 0, 0, 0);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_XDISTANCE, 24);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_YDISTANCE, 152);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_XSIZE, 350);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_YSIZE, 200);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_BGCOLOR, C'12,15,22');
   ObjectSetInteger(0, g_uiSummary, OBJPROP_COLOR, InpPanelFg);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_BORDER_COLOR, C'42,50,65');
   ObjectSetInteger(0, g_uiSummary, OBJPROP_FONTSIZE, 8);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_READONLY, true);
   ObjectSetInteger(0, g_uiSummary, OBJPROP_SELECTABLE, false);
   ObjectSetString(0, g_uiSummary, OBJPROP_TEXT, g_summary);
  }

void UpdateModeButton()
  {
   ObjectSetString(0, g_uiMode, OBJPROP_TEXT, g_autoTrade ? "MODE: AUTO-TRADE" : "MODE: ANALISIS ONLY");
   ObjectSetInteger(0, g_uiMode, OBJPROP_BGCOLOR, g_autoTrade ? C'170,52,52' : C'42,50,65');
  }

void UpdateScanButton()
  {
   ObjectSetString(0, g_uiScan, OBJPROP_TEXT, g_autoScan ? "AUTO-SCAN CANDLE: ON" : "AUTO-SCAN CANDLE: OFF");
   ObjectSetInteger(0, g_uiScan, OBJPROP_BGCOLOR, g_autoScan ? C'34,92,68' : C'42,50,65');
  }

void UpdatePanel()
  {
   ObjectSetString(0, g_uiStatus, OBJPROP_TEXT, g_status);
   ObjectSetString(0, g_uiSummary, OBJPROP_TEXT, g_summary);
  }
//+------------------------------------------------------------------+

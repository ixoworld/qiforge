---
name: weather-brief
description: Prepare a daily weather brief for a city using a one- to seven-day forecast.
---

Ask for the city if it is missing. Call this server's `get_weather_forecast` tool
with the city and requested number of days. The default is three days.

Read [the forecast format](references/forecast-format.md) before writing the
brief. Use the dates, units and conditions returned by the tool. If the city
cannot be found, ask for a more specific name.

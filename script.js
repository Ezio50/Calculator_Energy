"use strict";

/*
 * Локальный инженерный калькулятор аккумуляторной батареи участка ТУЗ.
 * Внешние библиотеки не используются: расчёты, CSV и график реализованы
 * стандартными возможностями браузера.
 */

const EPSILON = 1e-9;
const MAX_GRAPH_POINTS_PER_VARIANT = 1000;

const GRAPH_MODES = {
    voltage: {
        title: "Напряжение батареи",
        yLabel: "U, В",
        valueKey: "voltage",
        digits: 2,
        filename: "battery_voltage_graph.png"
    },
    dod: {
        title: "Глубина разряда",
        yLabel: "DoD, %",
        valueKey: "dod",
        digits: 2,
        filename: "battery_dod_graph.png"
    },
    energy: {
        title: "Израсходованная энергия батареи",
        yLabel: "E, Вт·ч",
        valueKey: "dischargedEnergyWh",
        digits: 2,
        filename: "battery_energy_graph.png"
    },
    efficiency: {
        title: "Суммарный КПД",
        yLabel: "η",
        valueKey: "totalEfficiency",
        digits: 4,
        filename: "battery_efficiency_graph.png"
    },
    summary: {
        title: "Сравнение подходящих вариантов",
        filename: "battery_summary_graph.png"
    }
};

const TABLE_CONFIGS = {
    load: {
        tableId: "loadTable",
        name: "Нагрузка",
        headers: ["Время", "Мощность"],
        columns: [
            { key: "time", label: "Время, с" },
            { key: "power", label: "Мощность, Вт" }
        ],
        defaults: [
            [600, 500],
            [1200, 350],
            [1800, 700]
        ]
    },
    vip: {
        tableId: "vipTable",
        name: "КПД ВИП",
        headers: ["Напряжение", "КПД"],
        columns: [
            { key: "voltage", label: "Напряжение, В" },
            { key: "efficiency", label: "КПД" }
        ],
        defaults: [
            [80, 0.91],
            [90, 0.93],
            [100, 0.95],
            [110, 0.96],
            [120, 0.95]
        ]
    },
    battery: {
        tableId: "batteryTable",
        name: "Аккумулятор",
        headers: ["DoD", "Напряжение"],
        columns: [
            { key: "dod", label: "DoD, %" },
            { key: "voltage", label: "Напряжение элемента, В" }
        ],
        defaults: [
            [0, 4.10],
            [10, 4.07],
            [20, 4.01],
            [40, 3.82],
            [60, 3.65],
            [80, 3.35],
            [100, 2.90]
        ]
    }
};

function byId(id) {
    const element = document.getElementById(id);
    if (!element) {
        throw new AppError(`Элемент интерфейса не найден: ${id}`);
    }
    return element;
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function parseUserNumber(value, fieldName) {
    const text = String(value ?? "").trim().replace(",", ".");
    if (text === "") {
        throw new AppError(`Поле "${fieldName}" не заполнено.`);
    }
    const number = Number(text);
    if (!Number.isFinite(number)) {
        throw new AppError(`Поле "${fieldName}" содержит некорректное число.`);
    }
    return number;
}

function formatNumber(value, digits = 3) {
    if (!Number.isFinite(value)) {
        return "";
    }
    const fixed = value.toFixed(digits);
    return fixed.replace(/\.?0+$/, "");
}

function csvCell(value) {
    const text = String(value ?? "");
    if (/[;"\r\n]/.test(text)) {
        return `"${text.replaceAll('"', '""')}"`;
    }
    return text;
}

function csvLine(values) {
    return values.map(csvCell).join(";");
}

function downloadText(filename, text, mimeType) {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

class AppError extends Error {
    constructor(message) {
        super(message);
        this.name = "AppError";
    }
}

class Logger {
    constructor(outputElement) {
        this.outputElement = outputElement;
        this.messages = [];
    }

    clear() {
        this.messages = [];
        this.outputElement.value = "";
    }

    info(message) {
        const time = new Date().toLocaleTimeString("ru-RU", { hour12: false });
        const line = `${time} | ${message}`;
        this.messages.push(line);
        this.outputElement.value = this.messages.join("\n");
        this.outputElement.scrollTop = this.outputElement.scrollHeight;
    }

    text() {
        return this.messages.join("\n");
    }

    exportTxt() {
        if (this.messages.length === 0) {
            throw new AppError("Логи пустые.");
        }
        downloadText(
            "battery_logs.txt",
            `\uFEFF${this.text()}`,
            "text/plain;charset=utf-8"
        );
    }

    openWindow() {
        const child = window.open("", "batteryCalculationLogs", "width=960,height=700");
        if (!child) {
            throw new AppError("Браузер заблокировал открытие окна логов.");
        }
        child.document.open();
        child.document.write(`<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<title>Логи расчёта</title>
<style>
body{margin:0;background:#0d1117;color:#d6deea;font:14px Consolas,monospace;}
header{position:sticky;top:0;background:#161b22;padding:12px 16px;border-bottom:1px solid #30363d;}
pre{white-space:pre-wrap;margin:0;padding:16px;line-height:1.45;}
</style>
</head>
<body>
<header>Логи расчёта аккумуляторной батареи</header>
<pre>${escapeHtml(this.text() || "Логи пустые.")}</pre>
</body>
</html>`);
        child.document.close();
        child.focus();
    }
}

class CsvService {
    static parse(text) {
        const cleaned = String(text ?? "").replace(/^\uFEFF/, "");
        const rows = [];
        let row = [];
        let cell = "";
        let inQuotes = false;

        for (let i = 0; i < cleaned.length; i += 1) {
            const char = cleaned[i];
            const next = cleaned[i + 1];

            if (char === '"') {
                if (inQuotes && next === '"') {
                    cell += '"';
                    i += 1;
                } else {
                    inQuotes = !inQuotes;
                }
                continue;
            }

            if (char === ";" && !inQuotes) {
                row.push(cell.trim());
                cell = "";
                continue;
            }

            if ((char === "\n" || char === "\r") && !inQuotes) {
                if (char === "\r" && next === "\n") {
                    i += 1;
                }
                row.push(cell.trim());
                if (row.some((value) => value !== "")) {
                    rows.push(row);
                }
                row = [];
                cell = "";
                continue;
            }

            cell += char;
        }

        row.push(cell.trim());
        if (row.some((value) => value !== "")) {
            rows.push(row);
        }

        return rows;
    }

    static hasHeader(row) {
        if (!row || row.length < 2) {
            return false;
        }
        const first = Number(String(row[0]).trim().replace(",", "."));
        const second = Number(String(row[1]).trim().replace(",", "."));
        return !Number.isFinite(first) || !Number.isFinite(second);
    }

    static rowsToCsv(headers, rows) {
        const lines = [csvLine(headers)];
        for (const row of rows) {
            lines.push(csvLine(row.map((value) => formatNumber(value, 8))));
        }
        return `\uFEFF${lines.join("\n")}`;
    }
}

class DataTableController {
    constructor(config) {
        this.config = config;
        this.table = byId(config.tableId);
        this.tbody = this.table.querySelector("tbody");
        if (!this.tbody) {
            throw new AppError(`В таблице "${config.name}" нет tbody.`);
        }
    }

    loadDefaults() {
        this.setRows(this.config.defaults);
    }

    clear() {
        this.tbody.innerHTML = "";
    }

    addRow(values = ["", ""]) {
        const row = document.createElement("tr");
        const first = document.createElement("td");
        const second = document.createElement("td");
        const action = document.createElement("td");

        first.appendChild(this.createInput(values[0], this.config.columns[0].label));
        second.appendChild(this.createInput(values[1], this.config.columns[1].label));
        action.className = "row-action-cell";
        action.appendChild(this.createDeleteButton(row));

        row.append(first, second, action);
        this.tbody.appendChild(row);
    }

    createInput(value, label) {
        const input = document.createElement("input");
        input.type = "number";
        input.step = "any";
        input.value = value;
        input.setAttribute("aria-label", label);
        return input;
    }

    createDeleteButton(row) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "row-delete";
        button.title = "Удалить строку";
        button.textContent = "×";
        button.addEventListener("click", () => row.remove());
        return button;
    }

    setRows(rows) {
        this.clear();
        for (const row of rows) {
            this.addRow(row);
        }
    }

    readRows() {
        const rows = [];
        const tableRows = Array.from(this.tbody.querySelectorAll("tr"));

        for (let index = 0; index < tableRows.length; index += 1) {
            const inputs = tableRows[index].querySelectorAll("input");
            const firstRaw = inputs[0]?.value.trim() ?? "";
            const secondRaw = inputs[1]?.value.trim() ?? "";
            const rowNumber = index + 1;

            if (firstRaw === "" && secondRaw === "") {
                continue;
            }
            if (firstRaw === "" || secondRaw === "") {
                throw new AppError(
                    `${this.config.name}: неполная строка ${rowNumber}.`
                );
            }

            rows.push([
                parseUserNumber(firstRaw, `${this.config.name}, строка ${rowNumber}, ${this.config.columns[0].label}`),
                parseUserNumber(secondRaw, `${this.config.name}, строка ${rowNumber}, ${this.config.columns[1].label}`)
            ]);
        }

        if (rows.length === 0) {
            throw new AppError(`${this.config.name}: таблица пуста.`);
        }

        return rows;
    }

    importCsv(text) {
        const rawRows = CsvService.parse(text);
        if (rawRows.length === 0) {
            throw new AppError(`${this.config.name}: CSV-файл пуст.`);
        }

        const startIndex = CsvService.hasHeader(rawRows[0]) ? 1 : 0;
        const parsedRows = [];

        for (let i = startIndex; i < rawRows.length; i += 1) {
            const row = rawRows[i];
            const sourceLine = i + 1;
            if (row.length < 2 || row[0] === "" || row[1] === "") {
                throw new AppError(
                    `${this.config.name}: неполная строка CSV ${sourceLine}.`
                );
            }
            parsedRows.push([
                parseUserNumber(row[0], `${this.config.name}, CSV строка ${sourceLine}, столбец 1`),
                parseUserNumber(row[1], `${this.config.name}, CSV строка ${sourceLine}, столбец 2`)
            ]);
        }

        if (parsedRows.length === 0) {
            throw new AppError(`${this.config.name}: в CSV нет строк данных.`);
        }

        this.setRows(parsedRows);
    }

    exportCsv() {
        const rows = this.readRows();
        downloadText(
            `${this.config.tableId}.csv`,
            CsvService.rowsToCsv(this.config.headers, rows),
            "text/csv;charset=utf-8"
        );
    }
}

class InterpolationCurve {
    constructor(points, name) {
        this.name = name;
        this.points = points
            .map((point) => ({ x: point.x, y: point.y }))
            .sort((a, b) => a.x - b.x);
        this.validate();
    }

    validate() {
        if (this.points.length === 0) {
            throw new AppError(`${this.name}: таблица интерполяции пуста.`);
        }
        for (let i = 0; i < this.points.length; i += 1) {
            const point = this.points[i];
            if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
                throw new AppError(`${this.name}: найдены некорректные числа.`);
            }
            if (i > 0 && Math.abs(point.x - this.points[i - 1].x) < EPSILON) {
                throw new AppError(`${this.name}: повторяется значение X = ${point.x}.`);
            }
        }
    }

    valueAt(x) {
        if (this.points.length === 1) {
            return this.points[0].y;
        }
        if (x <= this.points[0].x) {
            return this.points[0].y;
        }
        const last = this.points[this.points.length - 1];
        if (x >= last.x) {
            return last.y;
        }

        for (let i = 0; i < this.points.length - 1; i += 1) {
            const left = this.points[i];
            const right = this.points[i + 1];
            if (x >= left.x && x <= right.x) {
                const ratio = (x - left.x) / (right.x - left.x);
                return left.y + ratio * (right.y - left.y);
            }
        }

        return last.y;
    }
}

class LoadProfile {
    constructor(rows, durationSeconds) {
        this.rows = rows
            .map((row) => ({ time: row.time, power: row.power }))
            .sort((a, b) => a.time - b.time);
        this.durationSeconds = durationSeconds;
        this.validate();
    }

    validate() {
        if (this.rows.length === 0) {
            throw new AppError("Таблица нагрузки пуста.");
        }
        for (let i = 0; i < this.rows.length; i += 1) {
            const row = this.rows[i];
            if (!Number.isFinite(row.time) || !Number.isFinite(row.power)) {
                throw new AppError("Таблица нагрузки содержит некорректные числа.");
            }
            if (row.time <= 0) {
                throw new AppError("Время в таблице нагрузки должно быть больше нуля.");
            }
            if (row.power < 0) {
                throw new AppError("Мощность нагрузки не может быть отрицательной.");
            }
            if (i > 0 && row.time <= this.rows[i - 1].time) {
                throw new AppError("Время в таблице нагрузки должно строго возрастать.");
            }
        }
        const lastTime = this.rows[this.rows.length - 1].time;
        if (lastTime + EPSILON < this.durationSeconds) {
            throw new AppError(
                "Последнее время в таблице нагрузки меньше длительности ТУЗ."
            );
        }
    }

    loadEnergyWh() {
        let previousTime = 0;
        let energyWh = 0;

        for (const row of this.rows) {
            const segmentEnd = Math.min(row.time, this.durationSeconds);
            if (segmentEnd > previousTime) {
                energyWh += row.power * (segmentEnd - previousTime) / 3600;
                previousTime = segmentEnd;
            }
            if (previousTime >= this.durationSeconds - EPSILON) {
                break;
            }
        }

        return energyWh;
    }

    powerAtStepEnd(timeSeconds, currentIndex) {
        let index = currentIndex;
        while (
            index < this.rows.length - 1 &&
            timeSeconds > this.rows[index].time + EPSILON
        ) {
            index += 1;
        }
        return { power: this.rows[index].power, index };
    }
}

class BatteryCalculator {
    constructor(input, logger) {
        this.input = input;
        this.logger = logger;
        this.loadProfile = new LoadProfile(input.loadRows, input.shadowTime);
        this.vipCurve = new InterpolationCurve(input.vipRows, "КПД ВИП");
        this.batteryCurve = new InterpolationCurve(input.batteryRows, "Характеристика аккумулятора");
    }

    run() {
        this.validateInput();
        const accepted = [];
        const rejected = [];
        const all = [];
        const loadEnergyWh = this.loadProfile.loadEnergyWh();
        const cellEnergyWh = this.input.cellMass / this.input.specificMass;

        this.logger.info("Начало расчёта.");
        this.logger.info(`Энергия нагрузки за ТУЗ: ${formatNumber(loadEnergyWh, 4)} Вт·ч.`);
        this.logger.info(
            `Инженерная модель элемента: Eяч = масса / удельная масса = ${formatNumber(cellEnergyWh, 4)} Вт·ч.`
        );
        this.logger.info(
            `КПД БКС-АБ = ${formatNumber(this.input.etaBksAb, 4)}, КПД БКС-Н = ${formatNumber(this.input.etaBksLoad, 4)}.`
        );
        this.logger.info(
            `Старение = ${formatNumber(this.input.agingPercent, 2)}%, максимальный DoD = ${formatNumber(this.input.maxDod, 2)}%.`
        );

        for (
            let cells = this.input.cellsMin;
            cells <= this.input.cellsMax;
            cells += 1
        ) {
            this.logger.info(`Проверяется вариант: ${cells} последовательно соединённых элементов.`);
            const result = this.simulateVariant(cells, cellEnergyWh);
            all.push(result);
            if (result.accepted) {
                accepted.push(result);
                this.logger.info(
                    `Принят вариант ${cells}: масса ${formatNumber(result.massKg, 3)} кг, DoD ${formatNumber(result.dodPercent, 3)}%.`
                );
            } else {
                rejected.push(result);
                this.logger.info(`Отклонён вариант ${cells}: ${result.reason}`);
            }
        }

        accepted.sort((a, b) => a.massKg - b.massKg || a.cells - b.cells);
        this.logger.info(`Принятые варианты: ${accepted.length}.`);
        this.logger.info("Конец расчёта.");

        return { accepted, rejected, all, loadEnergyWh, cellEnergyWh };
    }

    validateInput() {
        const input = this.input;
        if (input.shadowTime <= 0) {
            throw new AppError("Длительность ТУЗ должна быть больше нуля.");
        }
        if (input.calcStep <= 0 || input.calcStep > 1) {
            throw new AppError("Шаг расчёта должен быть больше 0 и не больше 1 секунды.");
        }
        if (input.etaBksAb <= 0 || input.etaBksAb > 1) {
            throw new AppError("КПД БКС-АБ должен быть в диапазоне (0; 1].");
        }
        if (input.etaBksLoad <= 0 || input.etaBksLoad > 1) {
            throw new AppError("КПД БКС-Н должен быть в диапазоне (0; 1].");
        }
        if (input.agingPercent <= 0 || input.agingPercent > 100) {
            throw new AppError("Старение должно быть в диапазоне (0; 100].");
        }
        if (input.maxDod <= 0 || input.maxDod > 100) {
            throw new AppError("Максимальный DoD должен быть в диапазоне (0; 100].");
        }
        if (input.cellMass <= 0) {
            throw new AppError("Масса одного элемента должна быть больше нуля.");
        }
        if (input.specificMass <= 0) {
            throw new AppError("Удельная масса аккумулятора должна быть больше нуля.");
        }
        if (input.voltageMin >= input.voltageMax) {
            throw new AppError("Минимальное напряжение должно быть меньше максимального.");
        }
        if (input.cellsMin < 1 || input.cellsMax < input.cellsMin) {
            throw new AppError("Диапазон количества элементов задан некорректно.");
        }
    }

    simulateVariant(cells, cellEnergyWh) {
        const input = this.input;
        const massKg = cells * input.cellMass;
        const nominalEnergyWh = cells * cellEnergyWh;
        const agedEnergyWh = nominalEnergyWh * input.agingPercent / 100;
        const allowedEnergyByDodWh = agedEnergyWh * input.maxDod / 100;
        const graph = [];
        const sampleInterval = Math.max(
            input.calcStep,
            input.shadowTime / MAX_GRAPH_POINTS_PER_VARIANT
        );

        let elapsed = 0;
        let nextSampleAt = sampleInterval;
        let loadIndex = 0;
        let dischargedEnergyWh = 0;
        let dodPercent = 0;
        let cellVoltage = this.batteryCurve.valueAt(0);
        let batteryVoltage = cellVoltage * cells;
        let minVoltage = batteryVoltage;
        let maxVoltage = batteryVoltage;
        let vipEfficiency = this.vipCurve.valueAt(batteryVoltage);
        let totalEfficiency = input.etaBksAb * input.etaBksLoad * vipEfficiency;

        graph.push(this.makeGraphPoint(
            0,
            batteryVoltage,
            0,
            0,
            0,
            vipEfficiency,
            totalEfficiency
        ));

        if (batteryVoltage < input.voltageMin - EPSILON) {
            return this.makeResult({
                accepted: false,
                cells,
                massKg,
                nominalEnergyWh,
                agedEnergyWh,
                allowedEnergyByDodWh,
                dischargedEnergyWh,
                dodPercent,
                minVoltage,
                maxVoltage,
                graph,
                reason: "начальное напряжение ниже допустимого минимума"
            });
        }
        if (batteryVoltage > input.voltageMax + EPSILON) {
            return this.makeResult({
                accepted: false,
                cells,
                massKg,
                nominalEnergyWh,
                agedEnergyWh,
                allowedEnergyByDodWh,
                dischargedEnergyWh,
                dodPercent,
                minVoltage,
                maxVoltage,
                graph,
                reason: "начальное напряжение выше допустимого максимума"
            });
        }

        while (elapsed < input.shadowTime - EPSILON) {
            const nextTime = Math.min(input.shadowTime, elapsed + input.calcStep);
            const dt = nextTime - elapsed;
            const loadState = this.loadProfile.powerAtStepEnd(nextTime, loadIndex);
            const power = loadState.power;
            loadIndex = loadState.index;

            vipEfficiency = this.vipCurve.valueAt(batteryVoltage);
            totalEfficiency = input.etaBksAb * input.etaBksLoad * vipEfficiency;
            if (totalEfficiency <= 0 || !Number.isFinite(totalEfficiency)) {
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    graph,
                    reason: "суммарный КПД меньше или равен нулю"
                });
            }

            // Приближение: на шаге расчёта КПД ВИП берётся по напряжению
            // в начале шага. Модель легко заменить на более строгую.
            const loadEnergyStepWh = power * dt / 3600;
            const batteryEnergyStepWh = loadEnergyStepWh / totalEfficiency;
            dischargedEnergyWh += batteryEnergyStepWh;
            dodPercent = dischargedEnergyWh / agedEnergyWh * 100;

            if (dischargedEnergyWh > agedEnergyWh + EPSILON) {
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    graph,
                    reason: "энергии батареи недостаточно"
                });
            }

            if (dodPercent > input.maxDod + EPSILON) {
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    graph,
                    reason: "превышен допустимый DoD"
                });
            }

            cellVoltage = this.batteryCurve.valueAt(dodPercent);
            batteryVoltage = cellVoltage * cells;
            minVoltage = Math.min(minVoltage, batteryVoltage);
            maxVoltage = Math.max(maxVoltage, batteryVoltage);
            const pointVipEfficiency = this.vipCurve.valueAt(batteryVoltage);
            const pointTotalEfficiency = input.etaBksAb * input.etaBksLoad * pointVipEfficiency;

            if (batteryVoltage < input.voltageMin - EPSILON) {
                graph.push(this.makeGraphPoint(
                    nextTime,
                    batteryVoltage,
                    dodPercent,
                    dischargedEnergyWh,
                    power,
                    pointVipEfficiency,
                    pointTotalEfficiency
                ));
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    graph,
                    reason: "напряжение ниже допустимого минимума"
                });
            }

            if (batteryVoltage > input.voltageMax + EPSILON) {
                graph.push(this.makeGraphPoint(
                    nextTime,
                    batteryVoltage,
                    dodPercent,
                    dischargedEnergyWh,
                    power,
                    pointVipEfficiency,
                    pointTotalEfficiency
                ));
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    graph,
                    reason: "напряжение выше допустимого максимума"
                });
            }

            if (
                nextTime >= nextSampleAt - EPSILON ||
                nextTime >= input.shadowTime - EPSILON ||
                Math.abs(nextTime - this.loadProfile.rows[loadIndex].time) < EPSILON
            ) {
                graph.push(this.makeGraphPoint(
                    nextTime,
                    batteryVoltage,
                    dodPercent,
                    dischargedEnergyWh,
                    power,
                    pointVipEfficiency,
                    pointTotalEfficiency
                ));
                while (nextSampleAt <= nextTime + EPSILON) {
                    nextSampleAt += sampleInterval;
                }
            }

            elapsed = nextTime;
        }

        return this.makeResult({
            accepted: true,
            cells,
            massKg,
            nominalEnergyWh,
            agedEnergyWh,
            allowedEnergyByDodWh,
            dischargedEnergyWh,
            dodPercent,
            minVoltage,
            maxVoltage,
            graph,
            reason: "подходит"
        });
    }

    makeGraphPoint(time, voltage, dod, dischargedEnergyWh, power, vipEfficiency, totalEfficiency) {
        return {
            time,
            voltage,
            dod,
            dischargedEnergyWh,
            power,
            vipEfficiency,
            totalEfficiency
        };
    }

    makeResult(data) {
        return {
            ...data,
            deltaVoltage: data.maxVoltage - data.minVoltage
        };
    }
}

class GraphRenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.context = canvas.getContext("2d");
        this.results = [];
        this.mode = "voltage";
        this.zoom = 1;
        this.colors = [
            "#2166d1",
            "#c2410c",
            "#137333",
            "#7c3aed",
            "#b42318",
            "#047481",
            "#9a6700",
            "#3f3f46",
            "#c11574",
            "#2563eb",
            "#15803d",
            "#be123c"
        ];
        window.addEventListener("resize", () => this.draw());
        this.canvas.addEventListener("wheel", (event) => {
            event.preventDefault();
            this.setZoom(event.deltaY < 0 ? this.zoom * 1.2 : this.zoom / 1.2);
        }, { passive: false });
    }

    setData(results) {
        this.results = results || [];
        this.zoom = 1;
        this.draw();
    }

    setMode(mode) {
        if (!GRAPH_MODES[mode]) {
            throw new AppError("Неизвестный режим графика.");
        }
        this.mode = mode;
        this.zoom = 1;
        this.draw();
    }

    setZoom(value) {
        if (this.mode === "summary") {
            return;
        }
        this.zoom = Math.min(8, Math.max(1, value));
        this.draw();
    }

    resetZoom() {
        this.zoom = 1;
        this.draw();
    }

    savePng() {
        if (!this.results.length) {
            throw new AppError("Нет графика для сохранения.");
        }
        const config = GRAPH_MODES[this.mode] || GRAPH_MODES.voltage;
        const link = document.createElement("a");
        link.download = config.filename;
        link.href = this.canvas.toDataURL("image/png");
        link.click();
    }

    draw() {
        const rect = this.canvas.getBoundingClientRect();
        const width = Math.max(640, rect.width || 1200);
        const height = Math.max(360, rect.height || 640);
        const dpr = window.devicePixelRatio || 1;

        this.canvas.width = Math.round(width * dpr);
        this.canvas.height = Math.round(height * dpr);
        this.context.setTransform(dpr, 0, 0, dpr, 0, 0);

        const ctx = this.context;
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);

        if (!this.results.length) {
            this.drawEmpty(ctx, width, height);
            return;
        }

        if (this.mode === "summary") {
            this.drawSummary(ctx, width, height);
            return;
        }

        this.drawTimeMode(ctx, width, height);
    }

    drawTimeMode(ctx, width, height) {
        const config = GRAPH_MODES[this.mode] || GRAPH_MODES.voltage;
        const bounds = this.computeTimeBounds(config.valueKey);
        const left = 72;
        const right = 170;
        const top = 24;
        const bottom = 54;
        const plotWidth = width - left - right;
        const plotHeight = height - top - bottom;
        const xRange = this.applyZoom(bounds.minTime, bounds.maxTime);
        const valueRange = this.padRange(bounds.minValue, bounds.maxValue);
        const yRange = this.applyZoom(valueRange.min, valueRange.max);

        this.drawTimeGrid(ctx, left, top, plotWidth, plotHeight, xRange, yRange, config);
        this.drawTimeSeries(ctx, left, top, plotWidth, plotHeight, xRange, yRange, config);
        this.drawLegend(ctx, width, top);
    }

    drawEmpty(ctx, width, height) {
        ctx.fillStyle = "#647083";
        ctx.font = "15px Segoe UI, Arial";
        ctx.textAlign = "center";
        ctx.fillText("После расчёта здесь появится график напряжения.", width / 2, height / 2);
        ctx.textAlign = "left";
    }

    computeTimeBounds(valueKey) {
        let minTime = Infinity;
        let maxTime = -Infinity;
        let minValue = Infinity;
        let maxValue = -Infinity;

        for (const result of this.results) {
            for (const point of result.graph) {
                const value = this.pointValue(point, valueKey);
                if (!Number.isFinite(value)) {
                    continue;
                }
                minTime = Math.min(minTime, point.time);
                maxTime = Math.max(maxTime, point.time);
                minValue = Math.min(minValue, value);
                maxValue = Math.max(maxValue, value);
            }
        }

        if (Math.abs(maxTime - minTime) < EPSILON) {
            maxTime += 1;
        }
        if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) {
            minValue = 0;
            maxValue = 1;
        }

        return { minTime, maxTime, minValue, maxValue };
    }

    pointValue(point, valueKey) {
        return Number(point[valueKey]);
    }

    applyZoom(min, max) {
        const center = (min + max) / 2;
        const span = (max - min) / this.zoom;
        return {
            min: center - span / 2,
            max: center + span / 2
        };
    }

    padRange(min, max) {
        if (!Number.isFinite(min) || !Number.isFinite(max)) {
            return { min: 0, max: 1 };
        }
        if (Math.abs(max - min) < EPSILON) {
            const delta = Math.max(Math.abs(max) * 0.05, 1);
            return { min: min - delta, max: max + delta };
        }
        const padding = (max - min) * 0.08;
        return { min: min - padding, max: max + padding };
    }

    drawTimeGrid(ctx, left, top, plotWidth, plotHeight, xRange, yRange, config) {
        ctx.save();
        ctx.strokeStyle = "#d6dce5";
        ctx.lineWidth = 1;
        ctx.font = "12px Segoe UI, Arial";
        ctx.fillStyle = "#354154";

        for (let i = 0; i <= 10; i += 1) {
            const x = left + plotWidth * i / 10;
            ctx.beginPath();
            ctx.moveTo(x, top);
            ctx.lineTo(x, top + plotHeight);
            ctx.stroke();

            const value = xRange.min + (xRange.max - xRange.min) * i / 10;
            ctx.fillText(formatNumber(value, 0), x - 12, top + plotHeight + 22);
        }

        for (let i = 0; i <= 10; i += 1) {
            const y = top + plotHeight * i / 10;
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(left + plotWidth, y);
            ctx.stroke();

            const value = yRange.max - (yRange.max - yRange.min) * i / 10;
            ctx.fillText(formatNumber(value, config.digits), 12, y + 4);
        }

        ctx.strokeStyle = "#18202b";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(left, top, plotWidth, plotHeight);

        ctx.fillStyle = "#18202b";
        ctx.font = "13px Segoe UI, Arial";
        ctx.fillText(config.yLabel, 12, 18);
        ctx.fillText("t, с", left + plotWidth - 24, top + plotHeight + 42);
        ctx.restore();
    }

    drawTimeSeries(ctx, left, top, plotWidth, plotHeight, xRange, yRange, config) {
        const scaleX = (value) => left + (value - xRange.min) / (xRange.max - xRange.min) * plotWidth;
        const scaleY = (value) => top + (yRange.max - value) / (yRange.max - yRange.min) * plotHeight;

        ctx.save();
        ctx.beginPath();
        ctx.rect(left, top, plotWidth, plotHeight);
        ctx.clip();

        this.results.forEach((result, index) => {
            ctx.strokeStyle = this.colors[index % this.colors.length];
            ctx.lineWidth = 2;
            ctx.beginPath();
            let started = false;

            for (const point of result.graph) {
                const value = this.pointValue(point, config.valueKey);
                if (!Number.isFinite(value)) {
                    continue;
                }
                const x = scaleX(point.time);
                const y = scaleY(value);
                if (!started) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }
            }
            ctx.stroke();
        });

        ctx.restore();
    }

    drawSummary(ctx, width, height) {
        const left = 74;
        const right = 76;
        const top = 34;
        const bottom = 62;
        const plotWidth = width - left - right;
        const plotHeight = height - top - bottom;
        const massValues = this.results.map((result) => result.massKg);
        const dodValues = this.results.map((result) => result.dodPercent);
        const massRange = this.padRange(0, Math.max(...massValues));
        const dodRange = this.padRange(0, Math.max(...dodValues));
        const count = this.results.length;
        const step = plotWidth / Math.max(count, 1);
        const barWidth = Math.max(6, Math.min(30, step * 0.58));
        const scaleMass = (value) => top + (massRange.max - value) / (massRange.max - massRange.min) * plotHeight;
        const scaleDod = (value) => top + (dodRange.max - value) / (dodRange.max - dodRange.min) * plotHeight;

        ctx.save();
        this.drawSummaryGrid(ctx, left, top, plotWidth, plotHeight, massRange, dodRange);

        this.results.forEach((result, index) => {
            const centerX = left + step * index + step / 2;
            const y = scaleMass(result.massKg);
            ctx.fillStyle = "#2166d1";
            ctx.fillRect(centerX - barWidth / 2, y, barWidth, top + plotHeight - y);

            const labelStep = Math.max(1, Math.ceil(count / 14));
            if (index % labelStep === 0 || index === count - 1) {
                ctx.fillStyle = "#354154";
                ctx.font = "12px Segoe UI, Arial";
                ctx.textAlign = "center";
                ctx.fillText(String(result.cells), centerX, top + plotHeight + 22);
            }
        });

        ctx.strokeStyle = "#c2410c";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        this.results.forEach((result, index) => {
            const x = left + step * index + step / 2;
            const y = scaleDod(result.dodPercent);
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        ctx.stroke();

        this.results.forEach((result, index) => {
            const x = left + step * index + step / 2;
            const y = scaleDod(result.dodPercent);
            ctx.fillStyle = "#c2410c";
            ctx.beginPath();
            ctx.arc(x, y, 3, 0, Math.PI * 2);
            ctx.fill();
        });

        this.drawSummaryLegend(ctx, width, top);
        ctx.restore();
    }

    drawSummaryGrid(ctx, left, top, plotWidth, plotHeight, massRange, dodRange) {
        ctx.save();
        ctx.strokeStyle = "#d6dce5";
        ctx.lineWidth = 1;
        ctx.font = "12px Segoe UI, Arial";
        ctx.fillStyle = "#354154";
        ctx.textAlign = "left";

        for (let i = 0; i <= 5; i += 1) {
            const y = top + plotHeight * i / 5;
            ctx.beginPath();
            ctx.moveTo(left, y);
            ctx.lineTo(left + plotWidth, y);
            ctx.stroke();

            const mass = massRange.max - (massRange.max - massRange.min) * i / 5;
            const dod = dodRange.max - (dodRange.max - dodRange.min) * i / 5;
            ctx.fillText(formatNumber(mass, 1), 12, y + 4);
            ctx.textAlign = "right";
            ctx.fillText(formatNumber(dod, 1), left + plotWidth + 62, y + 4);
            ctx.textAlign = "left";
        }

        ctx.strokeStyle = "#18202b";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(left, top, plotWidth, plotHeight);

        ctx.fillStyle = "#18202b";
        ctx.font = "13px Segoe UI, Arial";
        ctx.fillText("масса, кг", 12, 20);
        ctx.textAlign = "right";
        ctx.fillText("DoD, %", left + plotWidth + 62, 20);
        ctx.textAlign = "center";
        ctx.fillText("количество элементов", left + plotWidth / 2, top + plotHeight + 44);
        ctx.restore();
    }

    drawSummaryLegend(ctx, width, top) {
        const x = width - 190;
        ctx.save();
        ctx.font = "12px Segoe UI, Arial";
        ctx.fillStyle = "#2166d1";
        ctx.fillRect(x, top, 14, 12);
        ctx.fillStyle = "#18202b";
        ctx.fillText("Масса", x + 22, top + 11);
        ctx.strokeStyle = "#c2410c";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, top + 30);
        ctx.lineTo(x + 16, top + 30);
        ctx.stroke();
        ctx.fillStyle = "#c2410c";
        ctx.beginPath();
        ctx.arc(x + 8, top + 30, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#18202b";
        ctx.fillText("DoD", x + 22, top + 34);
        ctx.restore();
    }

    drawLegend(ctx, width, top) {
        const x = width - 150;
        const maxVisible = 22;
        ctx.save();
        ctx.font = "12px Segoe UI, Arial";

        this.results.slice(0, maxVisible).forEach((result, index) => {
            const y = top + 16 + index * 18;
            ctx.fillStyle = this.colors[index % this.colors.length];
            ctx.fillRect(x, y - 10, 12, 12);
            ctx.fillStyle = "#18202b";
            ctx.fillText(`${result.cells} эл.`, x + 18, y);
        });

        if (this.results.length > maxVisible) {
            ctx.fillStyle = "#647083";
            ctx.fillText(`+ ${this.results.length - maxVisible} вариантов`, x, top + 16 + maxVisible * 18);
        }

        ctx.restore();
    }
}

class AppController {
    constructor() {
        this.logger = new Logger(byId("logOutput"));
        this.tables = {
            load: new DataTableController(TABLE_CONFIGS.load),
            vip: new DataTableController(TABLE_CONFIGS.vip),
            battery: new DataTableController(TABLE_CONFIGS.battery)
        };
        this.graph = new GraphRenderer(byId("voltageGraph"));
        this.lastCalculation = null;
        this.pendingImportTable = null;
    }

    init() {
        this.bindEvents();
        this.loadExample();
        this.graph.draw();
        this.setStatus("Готово");
    }

    bindEvents() {
        document.querySelectorAll(".tab-button").forEach((button) => {
            button.addEventListener("click", () => this.activateTab(button.dataset.tab));
        });

        document.querySelectorAll("[data-action]").forEach((button) => {
            button.addEventListener("click", () => this.handleTableAction(button));
        });

        document.querySelectorAll(".graph-mode").forEach((button) => {
            button.addEventListener("click", () => this.setGraphMode(button.dataset.graphMode));
        });

        byId("calculateBtn").addEventListener("click", () => this.calculate());
        byId("resetExampleBtn").addEventListener("click", () => this.loadExample());
        byId("exportResultsBtn").addEventListener("click", () => this.exportResults());
        byId("exportLogsBtn").addEventListener("click", () => this.safeAction(() => this.logger.exportTxt()));
        byId("clearLogsBtn").addEventListener("click", () => this.logger.clear());
        byId("openLogWindowBtn").addEventListener("click", () => this.safeAction(() => this.logger.openWindow()));
        byId("savePngBtn").addEventListener("click", () => this.safeAction(() => this.graph.savePng()));
        byId("zoomInBtn").addEventListener("click", () => this.graph.setZoom(this.graph.zoom * 1.25));
        byId("zoomOutBtn").addEventListener("click", () => this.graph.setZoom(this.graph.zoom / 1.25));
        byId("zoomResetBtn").addEventListener("click", () => this.graph.resetZoom());

        byId("csvFileInput").addEventListener("change", (event) => this.importSelectedCsv(event));
    }

    setGraphMode(mode) {
        this.safeAction(() => {
            this.graph.setMode(mode);
            document.querySelectorAll(".graph-mode").forEach((button) => {
                button.classList.toggle("active", button.dataset.graphMode === mode);
            });
            const config = GRAPH_MODES[mode] || GRAPH_MODES.voltage;
            this.setStatus(`График: ${config.title}`);
        });
    }

    activateTab(tabName) {
        document.querySelectorAll(".tab-button").forEach((button) => {
            button.classList.toggle("active", button.dataset.tab === tabName);
        });
        document.querySelectorAll(".tab-panel").forEach((panel) => {
            panel.classList.toggle("active", panel.dataset.tabPanel === tabName);
        });
    }

    handleTableAction(button) {
        const tableName = button.dataset.table;
        const action = button.dataset.action;
        const table = this.tables[tableName];

        this.safeAction(() => {
            if (action === "add-row") {
                table.addRow();
                return;
            }
            if (action === "clear-table") {
                table.clear();
                return;
            }
            if (action === "export-csv") {
                table.exportCsv();
                return;
            }
            if (action === "import-csv") {
                this.pendingImportTable = tableName;
                const input = byId("csvFileInput");
                input.value = "";
                input.click();
            }
        });
    }

    importSelectedCsv(event) {
        const file = event.target.files[0];
        const tableName = this.pendingImportTable;
        if (!file || !tableName) {
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            this.safeAction(() => {
                this.tables[tableName].importCsv(reader.result);
                this.setStatus(`CSV импортирован: ${TABLE_CONFIGS[tableName].name}`);
            });
        };
        reader.onerror = () => {
            this.showError("Не удалось прочитать CSV-файл.");
        };
        reader.readAsText(file, "utf-8");
    }

    loadExample() {
        byId("shadowTime").value = "1800";
        byId("calcStep").value = "1";
        byId("etaBksAb").value = "0.98";
        byId("etaBksLoad").value = "0.97";
        byId("agingPercent").value = "100";
        byId("maxDod").value = "80";
        byId("cellMass").value = "1.3";
        byId("specificMass").value = "0.006";
        byId("voltageMin").value = "80";
        byId("voltageMax").value = "120";
        byId("cellsMin").value = "20";
        byId("cellsMax").value = "60";

        Object.values(this.tables).forEach((table) => table.loadDefaults());
        this.lastCalculation = null;
        this.renderResults([]);
        this.graph.setData([]);
        this.logger.clear();
        this.logger.info("Загружен демонстрационный набор входных данных.");
        this.setStatus("Пример загружен");
    }

    collectInput() {
        const loadRows = this.tables.load.readRows().map((row) => ({
            time: row[0],
            power: row[1]
        }));
        const vipRows = this.tables.vip.readRows().map((row) => ({
            x: row[0],
            y: row[1]
        }));
        const batteryRows = this.tables.battery.readRows().map((row) => ({
            x: row[0],
            y: row[1]
        }));

        return {
            shadowTime: parseUserNumber(byId("shadowTime").value, "Длительность ТУЗ"),
            calcStep: parseUserNumber(byId("calcStep").value, "Шаг расчёта"),
            etaBksAb: parseUserNumber(byId("etaBksAb").value, "КПД БКС-АБ"),
            etaBksLoad: parseUserNumber(byId("etaBksLoad").value, "КПД БКС-Н"),
            agingPercent: parseUserNumber(byId("agingPercent").value, "Старение"),
            maxDod: parseUserNumber(byId("maxDod").value, "Максимальный DoD"),
            cellMass: parseUserNumber(byId("cellMass").value, "Масса одного элемента"),
            specificMass: parseUserNumber(byId("specificMass").value, "Удельная масса аккумулятора"),
            voltageMin: parseUserNumber(byId("voltageMin").value, "Минимальное напряжение"),
            voltageMax: parseUserNumber(byId("voltageMax").value, "Максимальное напряжение"),
            cellsMin: Math.trunc(parseUserNumber(byId("cellsMin").value, "Мин. число элементов")),
            cellsMax: Math.trunc(parseUserNumber(byId("cellsMax").value, "Макс. число элементов")),
            loadRows,
            vipRows,
            batteryRows
        };
    }

    calculate() {
        this.safeAction(() => {
            this.logger.clear();
            this.setStatus("Выполняется расчёт...");
            const input = this.collectInput();
            const calculator = new BatteryCalculator(input, this.logger);
            const calculation = calculator.run();
            this.lastCalculation = calculation;
            this.renderResults(calculation.accepted);
            this.graph.setData(calculation.accepted);
            this.setStatus(`Расчёт завершён. Подходящих вариантов: ${calculation.accepted.length}`);
        });
    }

    renderResults(results) {
        const tbody = byId("resultTable").querySelector("tbody");
        tbody.innerHTML = "";

        if (!results.length) {
            const row = document.createElement("tr");
            row.innerHTML = `<td colspan="8">Подходящие варианты не найдены.</td>`;
            tbody.appendChild(row);
            return;
        }

        for (const result of results) {
            const row = document.createElement("tr");
            row.className = "accepted";
            const values = [
                result.cells,
                formatNumber(result.dischargedEnergyWh, 3),
                formatNumber(result.massKg, 3),
                formatNumber(result.minVoltage, 3),
                formatNumber(result.maxVoltage, 3),
                formatNumber(result.deltaVoltage, 3),
                formatNumber(result.dodPercent, 3),
                "Да"
            ];

            for (const value of values) {
                const cell = document.createElement("td");
                cell.textContent = value;
                row.appendChild(cell);
            }
            row.lastElementChild.className = "status-ok";
            tbody.appendChild(row);
        }
    }

    exportResults() {
        this.safeAction(() => {
            if (!this.lastCalculation || this.lastCalculation.accepted.length === 0) {
                throw new AppError("Нет подходящих вариантов для экспорта.");
            }

            const results = this.lastCalculation.accepted;
            const lines = [];
            const cellsHeaders = results.map((result) => `${result.cells} эл.`);

            lines.push(csvLine(["Параметр", ...cellsHeaders]));
            lines.push(csvLine(["Разрядная энергия, Вт·ч", ...results.map((result) => formatNumber(result.dischargedEnergyWh, 6))]));
            lines.push(csvLine(["Масса, кг", ...results.map((result) => formatNumber(result.massKg, 6))]));
            lines.push(csvLine(["Минимальное напряжение, В", ...results.map((result) => formatNumber(result.minVoltage, 6))]));
            lines.push(csvLine(["Максимальное напряжение, В", ...results.map((result) => formatNumber(result.maxVoltage, 6))]));
            lines.push(csvLine(["ΔU, В", ...results.map((result) => formatNumber(result.deltaVoltage, 6))]));
            lines.push(csvLine(["DoD, %", ...results.map((result) => formatNumber(result.dodPercent, 6))]));
            lines.push(csvLine(["Подходит", ...results.map(() => "Да")]));
            lines.push("");
            lines.push(csvLine(["Время, с", ...cellsHeaders.map((header) => `Напряжение ${header}, В`)]));

            const maxGraphLength = Math.max(...results.map((result) => result.graph.length));
            for (let i = 0; i < maxGraphLength; i += 1) {
                const time = results[0].graph[Math.min(i, results[0].graph.length - 1)]?.time ?? "";
                const row = [formatNumber(time, 6)];
                for (const result of results) {
                    row.push(formatNumber(result.graph[i]?.voltage ?? "", 6));
                }
                lines.push(csvLine(row));
            }

            downloadText(
                "battery_results.csv",
                `\uFEFF${lines.join("\n")}`,
                "text/csv;charset=utf-8"
            );
            this.setStatus("Результаты экспортированы в CSV");
        });
    }

    safeAction(action) {
        try {
            action();
        } catch (error) {
            this.showError(error instanceof AppError
                ? error.message
                : "Внутренняя ошибка приложения. Подробности записаны в консоль браузера.");
            if (!(error instanceof AppError)) {
                console.error(error);
            }
        }
    }

    showError(message) {
        this.logger.info(`Ошибка: ${message}`);
        this.setStatus(message);
        alert(message);
    }

    setStatus(message) {
        byId("statusBar").textContent = message;
    }
}

document.addEventListener("DOMContentLoaded", () => {
    const app = new AppController();
    app.init();
    window.batteryCalculatorApp = app;
});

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
    crate: {
        title: "Текущий C-rate",
        yLabel: "C-rate",
        valueKey: "cRate",
        digits: 4,
        filename: "battery_crate_graph.png"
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
        name: "Разрядные кривые",
        headers: ["C-rate", "DoD", "Напряжение"],
        columns: [
            { key: "cRate", label: "C-rate" },
            { key: "dod", label: "DoD, %" },
            { key: "voltage", label: "Напряжение элемента, В" }
        ],
        defaults: [
            [0.2, 0, 4.10],
            [0.2, 10, 4.07],
            [0.2, 20, 4.01],
            [0.2, 40, 3.82],
            [0.2, 60, 3.65],
            [0.2, 80, 3.35],
            [0.2, 100, 2.90],
            [0.5, 0, 4.06],
            [0.5, 10, 4.03],
            [0.5, 20, 3.96],
            [0.5, 40, 3.76],
            [0.5, 60, 3.56],
            [0.5, 80, 3.25],
            [0.5, 100, 2.80],
            [1.0, 0, 4.00],
            [1.0, 10, 3.96],
            [1.0, 20, 3.88],
            [1.0, 40, 3.66],
            [1.0, 60, 3.44],
            [1.0, 80, 3.10],
            [1.0, 100, 2.70]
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

    static hasHeader(row, columnCount = 2) {
        if (!row || row.length < columnCount) {
            return false;
        }
        return row
            .slice(0, columnCount)
            .some((value) => !Number.isFinite(Number(String(value).trim().replace(",", "."))));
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

    addRow(values = []) {
        const row = document.createElement("tr");

        this.config.columns.forEach((column, index) => {
            const cell = document.createElement("td");
            cell.appendChild(this.createInput(values[index] ?? "", column.label));
            row.appendChild(cell);
        });

        const action = document.createElement("td");
        action.className = "row-action-cell";
        action.appendChild(this.createDeleteButton(row));
        row.appendChild(action);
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
            const rawValues = this.config.columns.map((_, columnIndex) => (
                inputs[columnIndex]?.value.trim() ?? ""
            ));
            const rowNumber = index + 1;

            if (rawValues.every((value) => value === "")) {
                continue;
            }
            if (rawValues.some((value) => value === "")) {
                throw new AppError(
                    `${this.config.name}: неполная строка ${rowNumber}.`
                );
            }

            rows.push(rawValues.map((value, columnIndex) => parseUserNumber(
                value,
                `${this.config.name}, строка ${rowNumber}, ${this.config.columns[columnIndex].label}`
            )));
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

        const columnCount = this.config.columns.length;
        const startIndex = CsvService.hasHeader(rawRows[0], columnCount) ? 1 : 0;
        const parsedRows = [];

        for (let i = startIndex; i < rawRows.length; i += 1) {
            const row = rawRows[i];
            const sourceLine = i + 1;
            const values = row.slice(0, columnCount);
            if (values.length < columnCount || values.some((value) => value === "")) {
                throw new AppError(
                    `${this.config.name}: неполная строка CSV ${sourceLine}.`
                );
            }
            parsedRows.push(values.map((value, columnIndex) => parseUserNumber(
                value,
                `${this.config.name}, CSV строка ${sourceLine}, столбец ${columnIndex + 1}`
            )));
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

class DischargeCurveSet {
    constructor(rows) {
        this.curves = this.buildCurves(rows);
        this.rates = Array.from(this.curves.keys()).sort((a, b) => a - b);
        this.minRate = this.rates[0];
        this.maxRate = this.rates[this.rates.length - 1];
    }

    buildCurves(rows) {
        if (!rows.length) {
            throw new AppError("Таблица разрядных кривых пуста.");
        }

        const grouped = new Map();
        for (const row of rows) {
            if (!Number.isFinite(row.cRate) || row.cRate <= 0) {
                throw new AppError("C-rate в таблице разрядных кривых должен быть больше нуля.");
            }
            if (!Number.isFinite(row.dod) || row.dod < 0 || row.dod > 100) {
                throw new AppError("DoD в таблице разрядных кривых должен быть в диапазоне 0...100%.");
            }
            if (!Number.isFinite(row.voltage) || row.voltage <= 0) {
                throw new AppError("Напряжение в таблице разрядных кривых должно быть больше нуля.");
            }

            if (!grouped.has(row.cRate)) {
                grouped.set(row.cRate, []);
            }
            grouped.get(row.cRate).push({ x: row.dod, y: row.voltage });
        }

        if (grouped.size === 0) {
            throw new AppError("Таблица разрядных кривых не содержит данных.");
        }

        const curves = new Map();
        for (const [cRate, points] of grouped.entries()) {
            points.sort((a, b) => a.x - b.x);
            this.validateCurve(cRate, points);
            curves.set(cRate, new InterpolationCurve(points, `Разрядная кривая ${formatNumber(cRate, 4)}C`));
        }

        return curves;
    }

    validateCurve(cRate, points) {
        if (points.length < 2) {
            throw new AppError(`Разрядная кривая ${formatNumber(cRate, 4)}C должна содержать минимум две точки.`);
        }

        const first = points[0].x;
        const last = points[points.length - 1].x;
        if (Math.abs(first) > EPSILON || Math.abs(last - 100) > EPSILON) {
            throw new AppError(
                `Разрядная кривая ${formatNumber(cRate, 4)}C должна покрывать DoD от 0 до 100%.`
            );
        }

        for (let i = 1; i < points.length; i += 1) {
            if (Math.abs(points[i].x - points[i - 1].x) < EPSILON) {
                throw new AppError(
                    `В разрядной кривой ${formatNumber(cRate, 4)}C повторяется DoD = ${formatNumber(points[i].x, 4)}%.`
                );
            }
        }
    }

    voltageAt(dod, cRate) {
        if (cRate > this.maxRate + EPSILON) {
            throw new AppError(
                `текущий C-rate ${formatNumber(cRate, 4)} выше максимальной заданной кривой ${formatNumber(this.maxRate, 4)}C`
            );
        }

        if (this.rates.length === 1 || cRate <= this.minRate + EPSILON) {
            return {
                voltage: this.curves.get(this.minRate).valueAt(dod),
                lowerRate: this.minRate,
                upperRate: this.minRate,
                belowRange: cRate < this.minRate - EPSILON
            };
        }

        for (let i = 0; i < this.rates.length - 1; i += 1) {
            const lowerRate = this.rates[i];
            const upperRate = this.rates[i + 1];
            if (cRate >= lowerRate - EPSILON && cRate <= upperRate + EPSILON) {
                const lowerVoltage = this.curves.get(lowerRate).valueAt(dod);
                const upperVoltage = this.curves.get(upperRate).valueAt(dod);
                const ratio = (cRate - lowerRate) / (upperRate - lowerRate);
                return {
                    voltage: lowerVoltage + ratio * (upperVoltage - lowerVoltage),
                    lowerRate,
                    upperRate,
                    belowRange: false
                };
            }
        }

        return {
            voltage: this.curves.get(this.maxRate).valueAt(dod),
            lowerRate: this.maxRate,
            upperRate: this.maxRate,
            belowRange: false
        };
    }

    averageVoltageForLowestRate() {
        const points = this.curves.get(this.minRate).points;
        let area = 0;

        for (let i = 0; i < points.length - 1; i += 1) {
            const left = points[i];
            const right = points[i + 1];
            area += (left.y + right.y) / 2 * (right.x - left.x);
        }

        return area / 100;
    }

    rateSummary() {
        if (this.rates.length === 1) {
            return `${formatNumber(this.minRate, 4)}C`;
        }
        return `${formatNumber(this.minRate, 4)}C...${formatNumber(this.maxRate, 4)}C`;
    }

    hasSingleCurve() {
        return this.rates.length === 1;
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
        this.dischargeCurves = new DischargeCurveSet(input.batteryRows);
    }

    run() {
        this.validateInput();
        const accepted = [];
        const rejected = [];
        const all = [];
        const loadEnergyWh = this.loadProfile.loadEnergyWh();
        const cellEnergyWh = this.input.cellMass / this.input.specificMass;
        const averageCellVoltage = this.dischargeCurves.averageVoltageForLowestRate();
        const cellCapacityAh = cellEnergyWh / averageCellVoltage;

        if (!Number.isFinite(cellCapacityAh) || cellCapacityAh <= 0) {
            throw new AppError("Не удалось вычислить ёмкость элемента по разрядным кривым.");
        }

        this.logger.info("Начало расчёта.");
        this.logger.info(`Энергия нагрузки за ТУЗ: ${formatNumber(loadEnergyWh, 4)} Вт·ч.`);
        this.logger.info(
            `Инженерная модель элемента: Eяч = масса / удельная масса = ${formatNumber(cellEnergyWh, 4)} Вт·ч.`
        );
        this.logger.info(
            `Среднее напряжение по самой низкой C-rate-кривой: ${formatNumber(averageCellVoltage, 4)} В.`
        );
        this.logger.info(`Расчётная ёмкость элемента: ${formatNumber(cellCapacityAh, 4)} А·ч.`);
        this.logger.info(`Диапазон разрядных C-rate-кривых: ${this.dischargeCurves.rateSummary()}.`);
        if (this.dischargeCurves.hasSingleCurve()) {
            this.logger.info("Задана одна C-rate-кривая: зависимость напряжения от C-rate фактически не моделируется.");
        }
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
            const result = this.simulateVariant(cells, cellEnergyWh, cellCapacityAh);
            all.push(result);
            if (result.accepted) {
                accepted.push(result);
                this.logger.info(
                    `Принят вариант ${cells}: масса ${formatNumber(result.massKg, 3)} кг, DoD ${formatNumber(result.dodPercent, 3)}%, max C-rate ${formatNumber(result.maxCRate, 4)}.`
                );
            } else {
                rejected.push(result);
                this.logger.info(`Отклонён вариант ${cells}: ${result.reason}`);
            }
        }

        accepted.sort((a, b) => a.massKg - b.massKg || a.cells - b.cells);
        this.logger.info(`Принятые варианты: ${accepted.length}.`);
        this.logger.info("Конец расчёта.");

        return {
            accepted,
            rejected,
            all,
            loadEnergyWh,
            cellEnergyWh,
            averageCellVoltage,
            cellCapacityAh
        };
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

    simulateVariant(cells, cellEnergyWh, cellCapacityAh) {
        const input = this.input;
        const massKg = cells * input.cellMass;
        const nominalEnergyWh = cells * cellEnergyWh;
        const agedEnergyWh = nominalEnergyWh * input.agingPercent / 100;
        const allowedEnergyByDodWh = agedEnergyWh * input.maxDod / 100;
        const agedCellCapacityAh = cellCapacityAh * input.agingPercent / 100;
        const graph = [];
        const sampleInterval = Math.max(
            input.calcStep,
            input.shadowTime / MAX_GRAPH_POINTS_PER_VARIANT
        );

        let elapsed = 0;
        let nextSampleAt = sampleInterval;
        let loadIndex = 0;
        let dischargedEnergyWh = 0;
        let dischargedAh = 0;
        let dodPercent = 0;
        let maxCRate = 0;
        let cRateSeconds = 0;
        let usedBelowMinCurve = false;

        let operatingPoint = this.solveOperatingPoint(cells, dodPercent, 0, null, agedCellCapacityAh);
        let batteryVoltage = operatingPoint.batteryVoltage;
        let minVoltage = batteryVoltage;
        let maxVoltage = batteryVoltage;

        graph.push(this.makeGraphPoint(
            0,
            batteryVoltage,
            0,
            0,
            0,
            0,
            operatingPoint.vipEfficiency,
            operatingPoint.totalEfficiency,
            0
        ));

        if (batteryVoltage < input.voltageMin - EPSILON) {
            return this.makeResult({
                accepted: false,
                cells,
                massKg,
                nominalEnergyWh,
                agedEnergyWh,
                allowedEnergyByDodWh,
                cellCapacityAh,
                agedCellCapacityAh,
                dischargedEnergyWh,
                dodPercent,
                minVoltage,
                maxVoltage,
                maxCRate,
                averageCRate: 0,
                graph,
                reason: "начальное напряжение ниже допустимого минимума",
                usedBelowMinCurve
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
                cellCapacityAh,
                agedCellCapacityAh,
                dischargedEnergyWh,
                dodPercent,
                minVoltage,
                maxVoltage,
                maxCRate,
                averageCRate: 0,
                graph,
                reason: "начальное напряжение выше допустимого максимума",
                usedBelowMinCurve
            });
        }

        while (elapsed < input.shadowTime - EPSILON) {
            const nextTime = Math.min(input.shadowTime, elapsed + input.calcStep);
            const dt = nextTime - elapsed;
            const loadState = this.loadProfile.powerAtStepEnd(nextTime, loadIndex);
            const power = loadState.power;
            loadIndex = loadState.index;

            try {
                operatingPoint = this.solveOperatingPoint(
                    cells,
                    dodPercent,
                    power,
                    batteryVoltage,
                    agedCellCapacityAh
                );
            } catch (error) {
                if (error instanceof AppError) {
                    return this.makeResult({
                        accepted: false,
                        cells,
                        massKg,
                        nominalEnergyWh,
                        agedEnergyWh,
                        allowedEnergyByDodWh,
                        cellCapacityAh,
                        agedCellCapacityAh,
                        dischargedEnergyWh,
                        dodPercent,
                        minVoltage,
                        maxVoltage,
                        maxCRate,
                        averageCRate: elapsed > 0 ? cRateSeconds / elapsed : 0,
                        graph,
                        reason: error.message,
                        usedBelowMinCurve
                    });
                }
                throw error;
            }

            usedBelowMinCurve = usedBelowMinCurve || operatingPoint.curveInfo.belowRange;
            maxCRate = Math.max(maxCRate, operatingPoint.cRate);
            cRateSeconds += operatingPoint.cRate * dt;

            const loadEnergyStepWh = power * dt / 3600;
            const batteryEnergyStepWh = loadEnergyStepWh / operatingPoint.totalEfficiency;
            const ahStep = operatingPoint.currentA * dt / 3600;
            dischargedEnergyWh += batteryEnergyStepWh;
            dischargedAh += ahStep;
            dodPercent = dischargedAh / agedCellCapacityAh * 100;

            if (dischargedEnergyWh > agedEnergyWh + EPSILON) {
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    cellCapacityAh,
                    agedCellCapacityAh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    maxCRate,
                    averageCRate: cRateSeconds / nextTime,
                    graph,
                    reason: "энергии батареи недостаточно",
                    usedBelowMinCurve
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
                    cellCapacityAh,
                    agedCellCapacityAh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    maxCRate,
                    averageCRate: cRateSeconds / nextTime,
                    graph,
                    reason: "превышен допустимый DoD",
                    usedBelowMinCurve
                });
            }

            try {
                operatingPoint = this.solveOperatingPoint(
                    cells,
                    dodPercent,
                    power,
                    operatingPoint.batteryVoltage,
                    agedCellCapacityAh
                );
            } catch (error) {
                if (error instanceof AppError) {
                    return this.makeResult({
                        accepted: false,
                        cells,
                        massKg,
                        nominalEnergyWh,
                        agedEnergyWh,
                        allowedEnergyByDodWh,
                        cellCapacityAh,
                        agedCellCapacityAh,
                        dischargedEnergyWh,
                        dodPercent,
                        minVoltage,
                        maxVoltage,
                        maxCRate,
                        averageCRate: cRateSeconds / nextTime,
                        graph,
                        reason: error.message,
                        usedBelowMinCurve
                    });
                }
                throw error;
            }

            batteryVoltage = operatingPoint.batteryVoltage;
            usedBelowMinCurve = usedBelowMinCurve || operatingPoint.curveInfo.belowRange;
            maxCRate = Math.max(maxCRate, operatingPoint.cRate);
            minVoltage = Math.min(minVoltage, batteryVoltage);
            maxVoltage = Math.max(maxVoltage, batteryVoltage);

            if (batteryVoltage < input.voltageMin - EPSILON) {
                graph.push(this.makeGraphPointFromOperatingPoint(
                    nextTime,
                    operatingPoint,
                    dodPercent,
                    dischargedEnergyWh,
                    power
                ));
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    cellCapacityAh,
                    agedCellCapacityAh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    maxCRate,
                    averageCRate: cRateSeconds / nextTime,
                    graph,
                    reason: "напряжение ниже допустимого минимума",
                    usedBelowMinCurve
                });
            }

            if (batteryVoltage > input.voltageMax + EPSILON) {
                graph.push(this.makeGraphPointFromOperatingPoint(
                    nextTime,
                    operatingPoint,
                    dodPercent,
                    dischargedEnergyWh,
                    power
                ));
                return this.makeResult({
                    accepted: false,
                    cells,
                    massKg,
                    nominalEnergyWh,
                    agedEnergyWh,
                    allowedEnergyByDodWh,
                    cellCapacityAh,
                    agedCellCapacityAh,
                    dischargedEnergyWh,
                    dodPercent,
                    minVoltage,
                    maxVoltage,
                    maxCRate,
                    averageCRate: cRateSeconds / nextTime,
                    graph,
                    reason: "напряжение выше допустимого максимума",
                    usedBelowMinCurve
                });
            }

            if (
                nextTime >= nextSampleAt - EPSILON ||
                nextTime >= input.shadowTime - EPSILON ||
                Math.abs(nextTime - this.loadProfile.rows[loadIndex].time) < EPSILON
            ) {
                graph.push(this.makeGraphPointFromOperatingPoint(
                    nextTime,
                    operatingPoint,
                    dodPercent,
                    dischargedEnergyWh,
                    power
                ));
                while (nextSampleAt <= nextTime + EPSILON) {
                    nextSampleAt += sampleInterval;
                }
            }

            elapsed = nextTime;
        }

        if (usedBelowMinCurve) {
            this.logger.info(
                `Вариант ${cells}: часть расчёта была ниже минимальной C-rate-кривой; использована кривая ${formatNumber(this.dischargeCurves.minRate, 4)}C.`
            );
        }

        return this.makeResult({
            accepted: true,
            cells,
            massKg,
            nominalEnergyWh,
            agedEnergyWh,
            allowedEnergyByDodWh,
            cellCapacityAh,
            agedCellCapacityAh,
            dischargedEnergyWh,
            dodPercent,
            minVoltage,
            maxVoltage,
            maxCRate,
            averageCRate: input.shadowTime > 0 ? cRateSeconds / input.shadowTime : 0,
            graph,
            reason: "подходит",
            usedBelowMinCurve
        });
    }

    solveOperatingPoint(cells, dodPercent, power, estimatedBatteryVoltage, agedCellCapacityAh) {
        if (agedCellCapacityAh <= 0) {
            throw new AppError("расчётная ёмкость элемента после старения меньше или равна нулю");
        }

        let batteryVoltage = estimatedBatteryVoltage;
        if (!Number.isFinite(batteryVoltage) || batteryVoltage <= 0) {
            batteryVoltage = this.dischargeCurves.voltageAt(dodPercent, 0).voltage * cells;
        }

        let curveInfo = this.dischargeCurves.voltageAt(dodPercent, 0);
        let vipEfficiency = this.vipCurve.valueAt(batteryVoltage);
        let totalEfficiency = this.input.etaBksAb * this.input.etaBksLoad * vipEfficiency;
        let batteryPowerW = 0;
        let currentA = 0;
        let cRate = 0;

        for (let iteration = 0; iteration < 10; iteration += 1) {
            vipEfficiency = this.vipCurve.valueAt(batteryVoltage);
            totalEfficiency = this.input.etaBksAb * this.input.etaBksLoad * vipEfficiency;
            if (totalEfficiency <= 0 || !Number.isFinite(totalEfficiency)) {
                throw new AppError("суммарный КПД меньше или равен нулю");
            }

            batteryPowerW = power / totalEfficiency;
            currentA = batteryVoltage > 0 ? batteryPowerW / batteryVoltage : 0;
            cRate = currentA / agedCellCapacityAh;
            curveInfo = this.dischargeCurves.voltageAt(dodPercent, cRate);
            const nextBatteryVoltage = curveInfo.voltage * cells;

            if (Math.abs(nextBatteryVoltage - batteryVoltage) < 1e-6) {
                batteryVoltage = nextBatteryVoltage;
                break;
            }

            batteryVoltage = (batteryVoltage + nextBatteryVoltage) / 2;
        }

        vipEfficiency = this.vipCurve.valueAt(batteryVoltage);
        totalEfficiency = this.input.etaBksAb * this.input.etaBksLoad * vipEfficiency;
        if (totalEfficiency <= 0 || !Number.isFinite(totalEfficiency)) {
            throw new AppError("суммарный КПД меньше или равен нулю");
        }
        batteryPowerW = power / totalEfficiency;
        currentA = batteryVoltage > 0 ? batteryPowerW / batteryVoltage : 0;
        cRate = currentA / agedCellCapacityAh;
        curveInfo = this.dischargeCurves.voltageAt(dodPercent, cRate);
        batteryVoltage = curveInfo.voltage * cells;

        return {
            batteryVoltage,
            cellVoltage: curveInfo.voltage,
            vipEfficiency,
            totalEfficiency,
            batteryPowerW,
            currentA,
            cRate,
            curveInfo
        };
    }

    makeGraphPointFromOperatingPoint(time, operatingPoint, dod, dischargedEnergyWh, power) {
        return this.makeGraphPoint(
            time,
            operatingPoint.batteryVoltage,
            dod,
            dischargedEnergyWh,
            power,
            operatingPoint.cRate,
            operatingPoint.vipEfficiency,
            operatingPoint.totalEfficiency,
            operatingPoint.currentA
        );
    }

    makeGraphPoint(time, voltage, dod, dischargedEnergyWh, power, cRate, vipEfficiency, totalEfficiency, currentA) {
        return {
            time,
            voltage,
            dod,
            dischargedEnergyWh,
            power,
            cRate,
            vipEfficiency,
            totalEfficiency,
            currentA
        };
    }

    makeResult(data) {
        return {
            ...data,
            deltaVoltage: data.maxVoltage - data.minVoltage,
            maxCRate: data.maxCRate ?? 0,
            averageCRate: data.averageCRate ?? 0,
            cellCapacityAh: data.cellCapacityAh ?? 0,
            agedCellCapacityAh: data.agedCellCapacityAh ?? 0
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
        this.views = {};
        this.lastPlot = null;
        this.dragState = null;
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
            const factor = event.deltaY < 0 ? 0.8 : 1.25;
            this.zoomAtMouseEvent(event, factor);
        }, { passive: false });
        this.canvas.addEventListener("pointerdown", (event) => this.startPan(event));
        this.canvas.addEventListener("pointermove", (event) => this.movePan(event));
        this.canvas.addEventListener("pointerup", (event) => this.finishPan(event));
        this.canvas.addEventListener("pointercancel", (event) => this.finishPan(event));
        this.canvas.addEventListener("mouseleave", (event) => this.finishPan(event));
    }

    setData(results) {
        this.results = results || [];
        this.views = {};
        this.lastPlot = null;
        this.zoom = 1;
        this.draw();
    }

    setMode(mode) {
        if (!GRAPH_MODES[mode]) {
            throw new AppError("Неизвестный режим графика.");
        }
        this.mode = mode;
        this.canvas.classList.toggle("no-pan", mode === "summary");
        this.zoom = 1;
        this.draw();
    }

    setZoom(value) {
        if (this.mode === "summary") {
            return;
        }
        const nextZoom = Math.min(80, Math.max(1, value));
        const factor = this.zoom / nextZoom;
        this.zoomAtPlotFraction(0.5, 0.5, factor);
    }

    resetZoom() {
        delete this.views[this.mode];
        this.lastPlot = null;
        this.zoom = 1;
        this.draw();
    }

    zoomAtMouseEvent(event, factor) {
        if (this.mode === "summary" || !this.results.length) {
            return;
        }
        if (!this.lastPlot) {
            this.draw();
        }
        const point = this.canvasPoint(event);
        const fraction = this.plotFraction(point.x, point.y);
        this.zoomAtPlotFraction(fraction.x, fraction.y, factor);
    }

    zoomAtPlotFraction(xFraction, yFraction, factor) {
        if (this.mode === "summary" || !this.results.length) {
            return;
        }
        if (!this.lastPlot) {
            this.draw();
        }
        const plot = this.lastPlot;
        if (!plot) {
            return;
        }

        const xRange = plot.xRange;
        const yRange = plot.yRange;
        const anchorX = xRange.min + (xRange.max - xRange.min) * xFraction;
        const anchorY = yRange.max - (yRange.max - yRange.min) * yFraction;

        const nextX = {
            min: anchorX - (anchorX - xRange.min) * factor,
            max: anchorX + (xRange.max - anchorX) * factor
        };
        const nextY = {
            min: anchorY - (anchorY - yRange.min) * factor,
            max: anchorY + (yRange.max - anchorY) * factor
        };

        this.views[this.mode] = {
            x: this.constrainRange(nextX, plot.fullX, plot.minXSpan),
            y: this.constrainRange(nextY, plot.fullY, plot.minYSpan)
        };
        this.draw();
    }

    startPan(event) {
        if (this.mode === "summary" || event.button !== 0 || !this.results.length) {
            return;
        }
        if (!this.lastPlot) {
            this.draw();
        }
        const plot = this.lastPlot;
        const point = this.canvasPoint(event);
        if (!plot || !this.isInsidePlot(point.x, point.y, plot)) {
            return;
        }

        event.preventDefault();
        this.dragState = {
            pointerId: event.pointerId,
            startX: point.x,
            startY: point.y,
            xRange: { ...plot.xRange },
            yRange: { ...plot.yRange }
        };
        this.canvas.setPointerCapture(event.pointerId);
        this.canvas.classList.add("panning");
    }

    movePan(event) {
        if (!this.dragState || event.pointerId !== this.dragState.pointerId || !this.lastPlot) {
            return;
        }
        event.preventDefault();
        const plot = this.lastPlot;
        const point = this.canvasPoint(event);
        const dx = point.x - this.dragState.startX;
        const dy = point.y - this.dragState.startY;
        const xSpan = this.dragState.xRange.max - this.dragState.xRange.min;
        const ySpan = this.dragState.yRange.max - this.dragState.yRange.min;
        const dataDx = -dx / plot.plotWidth * xSpan;
        const dataDy = dy / plot.plotHeight * ySpan;

        this.views[this.mode] = {
            x: this.constrainRange({
                min: this.dragState.xRange.min + dataDx,
                max: this.dragState.xRange.max + dataDx
            }, plot.fullX, plot.minXSpan),
            y: this.constrainRange({
                min: this.dragState.yRange.min + dataDy,
                max: this.dragState.yRange.max + dataDy
            }, plot.fullY, plot.minYSpan)
        };
        this.draw();
    }

    finishPan(event) {
        if (!this.dragState) {
            return;
        }
        const pointerId = event.pointerId ?? this.dragState.pointerId;
        if (this.canvas.hasPointerCapture(pointerId)) {
            this.canvas.releasePointerCapture(pointerId);
        }
        this.dragState = null;
        this.canvas.classList.remove("panning");
    }

    canvasPoint(event) {
        const rect = this.canvas.getBoundingClientRect();
        return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top
        };
    }

    plotFraction(x, y) {
        const plot = this.lastPlot;
        if (!plot) {
            return { x: 0.5, y: 0.5 };
        }
        return {
            x: this.clamp((x - plot.left) / plot.plotWidth, 0, 1),
            y: this.clamp((y - plot.top) / plot.plotHeight, 0, 1)
        };
    }

    isInsidePlot(x, y, plot) {
        return (
            x >= plot.left &&
            x <= plot.left + plot.plotWidth &&
            y >= plot.top &&
            y <= plot.top + plot.plotHeight
        );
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
            this.lastPlot = null;
            this.zoom = 1;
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
        const fullX = { min: bounds.minTime, max: bounds.maxTime };
        const valueRange = this.padRange(bounds.minValue, bounds.maxValue);
        const fullY = { min: valueRange.min, max: valueRange.max };
        const view = this.currentView(fullX, fullY);
        const xRange = view.x;
        const yRange = view.y;
        const minXSpan = Math.max((fullX.max - fullX.min) / 500, EPSILON);
        const minYSpan = Math.max((fullY.max - fullY.min) / 500, EPSILON);

        this.zoom = Math.max(1, (fullX.max - fullX.min) / (xRange.max - xRange.min));
        this.lastPlot = {
            left,
            top,
            plotWidth,
            plotHeight,
            xRange: { ...xRange },
            yRange: { ...yRange },
            fullX,
            fullY,
            minXSpan,
            minYSpan
        };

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

    currentView(fullX, fullY) {
        const saved = this.views[this.mode];
        const minXSpan = Math.max((fullX.max - fullX.min) / 500, EPSILON);
        const minYSpan = Math.max((fullY.max - fullY.min) / 500, EPSILON);

        if (!saved) {
            this.views[this.mode] = {
                x: { ...fullX },
                y: { ...fullY }
            };
            return this.views[this.mode];
        }

        this.views[this.mode] = {
            x: this.constrainRange(saved.x, fullX, minXSpan),
            y: this.constrainRange(saved.y, fullY, minYSpan)
        };
        return this.views[this.mode];
    }

    constrainRange(range, full, minSpan) {
        const fullSpan = full.max - full.min;
        if (!Number.isFinite(fullSpan) || fullSpan <= 0) {
            return { ...full };
        }

        let span = range.max - range.min;
        if (!Number.isFinite(span) || span >= fullSpan) {
            return { ...full };
        }
        span = Math.max(span, minSpan);

        let center = (range.min + range.max) / 2;
        center = this.clamp(center, full.min + span / 2, full.max - span / 2);

        let min = center - span / 2;
        let max = center + span / 2;

        if (min < full.min) {
            max += full.min - min;
            min = full.min;
        }
        if (max > full.max) {
            min -= max - full.max;
            max = full.max;
        }

        return {
            min: Math.max(full.min, min),
            max: Math.min(full.max, max)
        };
    }

    clamp(value, min, max) {
        if (min > max) {
            return (min + max) / 2;
        }
        return Math.min(max, Math.max(min, value));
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
        const cRatePercentValues = this.results.map((result) => result.maxCRate * 100);
        const massRange = this.padRange(0, Math.max(...massValues));
        const diagnosticRange = this.padRange(0, Math.max(...dodValues, ...cRatePercentValues));
        const count = this.results.length;
        const step = plotWidth / Math.max(count, 1);
        const barWidth = Math.max(6, Math.min(30, step * 0.58));
        const scaleMass = (value) => top + (massRange.max - value) / (massRange.max - massRange.min) * plotHeight;
        const scaleDiagnostic = (value) => top + (diagnosticRange.max - value) / (diagnosticRange.max - diagnosticRange.min) * plotHeight;

        ctx.save();
        this.drawSummaryGrid(ctx, left, top, plotWidth, plotHeight, massRange, diagnosticRange);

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
            const y = scaleDiagnostic(result.dodPercent);
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        ctx.stroke();

        this.results.forEach((result, index) => {
            const x = left + step * index + step / 2;
            const y = scaleDiagnostic(result.dodPercent);
            ctx.fillStyle = "#c2410c";
            ctx.beginPath();
            ctx.arc(x, y, 3, 0, Math.PI * 2);
            ctx.fill();
        });

        ctx.strokeStyle = "#137333";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        this.results.forEach((result, index) => {
            const x = left + step * index + step / 2;
            const y = scaleDiagnostic(result.maxCRate * 100);
            if (index === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        });
        ctx.stroke();
        ctx.setLineDash([]);

        this.drawSummaryLegend(ctx, width, top);
        ctx.restore();
    }

    drawSummaryGrid(ctx, left, top, plotWidth, plotHeight, massRange, diagnosticRange) {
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
            const diagnostic = diagnosticRange.max - (diagnosticRange.max - diagnosticRange.min) * i / 5;
            ctx.fillText(formatNumber(mass, 1), 12, y + 4);
            ctx.textAlign = "right";
            ctx.fillText(formatNumber(diagnostic, 1), left + plotWidth + 62, y + 4);
            ctx.textAlign = "left";
        }

        ctx.strokeStyle = "#18202b";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(left, top, plotWidth, plotHeight);

        ctx.fillStyle = "#18202b";
        ctx.font = "13px Segoe UI, Arial";
        ctx.fillText("масса, кг", 12, 20);
        ctx.textAlign = "right";
        ctx.fillText("DoD %, C-rate×100", left + plotWidth + 62, 20);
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
        ctx.strokeStyle = "#137333";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(x, top + 50);
        ctx.lineTo(x + 16, top + 50);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#18202b";
        ctx.fillText("Max C-rate ×100", x + 22, top + 54);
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
            cRate: row[0],
            dod: row[1],
            voltage: row[2]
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
            row.innerHTML = `<td colspan="11">Подходящие варианты не найдены.</td>`;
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
                formatNumber(result.maxCRate, 4),
                formatNumber(result.averageCRate, 4),
                formatNumber(result.cellCapacityAh, 4),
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
            lines.push(csvLine(["Макс. C-rate", ...results.map((result) => formatNumber(result.maxCRate, 6))]));
            lines.push(csvLine(["Средний C-rate", ...results.map((result) => formatNumber(result.averageCRate, 6))]));
            lines.push(csvLine(["Ёмкость элемента, А·ч", ...results.map((result) => formatNumber(result.cellCapacityAh, 6))]));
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

            lines.push("");
            lines.push(csvLine(["Время, с", ...cellsHeaders.map((header) => `C-rate ${header}`)]));
            for (let i = 0; i < maxGraphLength; i += 1) {
                const time = results[0].graph[Math.min(i, results[0].graph.length - 1)]?.time ?? "";
                const row = [formatNumber(time, 6)];
                for (const result of results) {
                    row.push(formatNumber(result.graph[i]?.cRate ?? "", 6));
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

'use client';

import { useEffect, useRef, useState } from 'react';
import * as fabric from 'fabric';
import jsPDF from 'jspdf';

type Mode = 'select' | 'wire';
type TerminalSide = 'left' | 'right' | 'top' | 'bottom';

interface TerminalInfo {
    objId: string;
    side: TerminalSide;
}

interface WireMeta {
    from: TerminalInfo;
    to: TerminalInfo;
}

const GRID = 20;
const CANVAS_W = 1400;
const CANVAS_H = 900;
const MIN_X = 20;
const MIN_Y = 20;

export default function SchematicEditor() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const fabricRef = useRef<fabric.Canvas | null>(null);

    const [mode, setMode] = useState<Mode>('select');
    const modeRef = useRef<Mode>('select');

    const pendingTerminalRef = useRef<TerminalInfo | null>(null);
    const wiresRef = useRef<fabric.Object[]>([]);
    const terminalsRef = useRef<fabric.Object[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [selectedName, setSelectedName] = useState('');
    const [selectedValue, setSelectedValue] = useState('');

    // 모드 변경 시 단자 보이기/숨기기
    useEffect(() => {
        modeRef.current = mode;
        const c = fabricRef.current;
        if (!c) return;
        terminalsRef.current.forEach((t) => {
            t.visible = mode === 'wire';
        });
        c.requestRenderAll();
    }, [mode]);

    // 캔버스 초기화
    useEffect(() => {
        if (!canvasRef.current) return;

        const canvas = new fabric.Canvas(canvasRef.current, {
            width: CANVAS_W,
            height: CANVAS_H,
            selection: true,
        });
        fabricRef.current = canvas;

        makeGrid(canvas);

        // 오브젝트 이동
        canvas.on('object:moving', (e) => {
            const target = e.target as any;
            if (!target) return;

            // 와이어 핸들이면 여기로
            if (target._isWireHandle) {
                handleWireHandleMove(target);
                return;
            }

            // 일반 오브젝트는 스냅 + 최소 좌표
            const snappedLeft = Math.round((target.left ?? 0) / GRID) * GRID;
            const snappedTop = Math.round((target.top ?? 0) / GRID) * GRID;
            target.left = Math.max(MIN_X, snappedLeft);
            target.top = Math.max(MIN_Y, snappedTop);
            target.setCoords();

            updateForObject(target);

            // 단자 위로
            terminalsRef.current.forEach((term) => {
                const anyTerm = term as any;
                if (typeof anyTerm.bringToFront === 'function') anyTerm.bringToFront();
            });
        });

        // 선택 → 속성
        canvas.on('selection:created', (e) => {
            const target = e.selected?.[0] as any;
            handleSelect(target);
        });
        canvas.on('selection:updated', (e) => {
            const target = e.selected?.[0] as any;
            handleSelect(target);
        });
        canvas.on('selection:cleared', () => {
            setSelectedId(null);
            setSelectedName('');
            setSelectedValue('');
        });

        // 단자 클릭 → 배선
        canvas.on('mouse:down', (opt) => {
            const currentMode = modeRef.current;
            const target = opt.target as any;
            if (currentMode !== 'wire') return;

            if (target && target._isTerminal) {
                const info: TerminalInfo = {
                    objId: target._parentId,
                    side: target._side,
                };
                if (!pendingTerminalRef.current) {
                    pendingTerminalRef.current = info;
                } else {
                    makeWire(pendingTerminalRef.current, info);
                    pendingTerminalRef.current = null;
                }
            }
        });

        return () => {
            canvas.dispose();
        };
    }, []);

    // 선택된 오브젝트를 사이드바에 표시
    function handleSelect(target: any) {
        if (!target) {
            setSelectedId(null);
            setSelectedName('');
            setSelectedValue('');
            return;
        }
        // 핸들/와이어/단자는 속성 편집 제외
        if (target._isWireHandle || target._isWire || target._isTerminal) {
            setSelectedId(null);
            setSelectedName('');
            setSelectedValue('');
            return;
        }

        const id = target.id as string | undefined;
        setSelectedId(id ?? null);
        const props = target._props || {};
        setSelectedName(props.name || '');
        setSelectedValue(props.value || '');
    }

    // 그리드 배경
    function makeGrid(canvas: fabric.Canvas) {
        const c = document.createElement('canvas');
        c.width = GRID;
        c.height = GRID;
        const ctx = c.getContext('2d')!;
        ctx.strokeStyle = '#ddd';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(GRID, 0);
        ctx.moveTo(0, 0);
        ctx.lineTo(0, GRID);
        ctx.stroke();

        const pattern = new fabric.Pattern({ source: c, repeat: 'repeat' });
        canvas.backgroundColor = pattern as any;
        canvas.renderAll();
    }

    // ===== 부품 추가들 =====
    function addResistor() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 80,
            height: 30,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('R1', {
            fontSize: 14,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 200,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'resistor';
        group._terminals = ['left', 'right'] as TerminalSide[];
        group._props = { name: 'R1', value: '10k' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addCapacitor() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 50,
            height: 50,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('C1', {
            fontSize: 14,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 240,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'capacitor';
        group._terminals = ['left', 'right'] as TerminalSide[];
        group._props = { name: 'C1', value: '10uF' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addInductor() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 70,
            height: 30,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('L1', {
            fontSize: 14,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 280,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'inductor';
        group._terminals = ['left', 'right'] as TerminalSide[];
        group._props = { name: 'L1', value: '1mH' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addVcc() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Triangle({
            width: 40,
            height: 50,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('VCC', {
            fontSize: 12,
            originX: 'center',
            originY: 'center',
            top: 20,
        });
        const group = new fabric.Group([body, label], {
            left: 260,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'vcc';
        group._terminals = ['bottom'] as TerminalSide[];
        group._props = { name: 'VCC', value: '' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addGnd() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 40,
            height: 8,
            fill: '#000',
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body], {
            left: 320,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'gnd';
        group._terminals = ['top'] as TerminalSide[];
        group._props = { name: 'GND', value: '' };
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addDiode() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 60,
            height: 30,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('D1', {
            fontSize: 14,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 360,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'diode';
        group._terminals = ['left', 'right'] as TerminalSide[];
        group._props = { name: 'D1', value: '' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addLED() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 60,
            height: 30,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('LED1', {
            fontSize: 12,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 400,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'led';
        group._terminals = ['left', 'right'] as TerminalSide[];
        group._props = { name: 'LED1', value: '' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addNPN() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Rect({
            width: 60,
            height: 60,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('Q1', {
            fontSize: 14,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 440,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'npn';
        group._terminals = ['left', 'top', 'bottom'] as TerminalSide[];
        group._props = { name: 'Q1', value: 'NPN' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addOpamp() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Triangle({
            width: 80,
            height: 80,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
            angle: 90,
        });
        const label = new fabric.Text('U1', {
            fontSize: 12,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 500,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'opamp';
        group._terminals = ['left', 'right', 'bottom'] as TerminalSide[];
        group._props = { name: 'U1', value: '' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    function addConnector() {
        const c = fabricRef.current;
        if (!c) return;
        const body = new fabric.Circle({
            radius: 14,
            fill: '#fff',
            stroke: '#000',
            strokeWidth: 2,
            originX: 'center',
            originY: 'center',
        });
        const label = new fabric.Text('J1', {
            fontSize: 12,
            originX: 'center',
            originY: 'center',
        });
        const group = new fabric.Group([body, label], {
            left: 560,
            top: 200,
            originX: 'center',
            originY: 'center',
            hasControls: false,
            selectable: true,
        }) as any;
        group.id = 'sym-' + Math.random().toString(36).slice(2);
        group._type = 'connector';
        group._terminals = ['right'] as TerminalSide[];
        group._props = { name: 'J1', value: '' };
        group._labelIndex = 1;
        c.add(group);
        c.setActiveObject(group);
        makeTerminalsForSymbol(group);
    }

    // 👉 여기! 단자 생성 함수
    function makeTerminalsForSymbol(symbol: any) {
        const c = fabricRef.current;
        if (!c) return;
        const terminals: TerminalSide[] = symbol._terminals || [];

        terminals.forEach((side) => {
            const p = getTerminalPoint(symbol, side);
            const term = new fabric.Circle({
                left: p.x,
                top: p.y,
                radius: 4,
                fill: '#0b6bcb',
                originX: 'center',
                originY: 'center',
                selectable: false,
                evented: true,
                visible: modeRef.current === 'wire',
            }) as any;

            term._isTerminal = true;
            term._parentId = symbol.id;
            term._side = side;

            c.add(term);
            terminalsRef.current.push(term);

            const anyTerm = term as any;
            if (typeof anyTerm.bringToFront === 'function') anyTerm.bringToFront();
        });

        c.requestRenderAll();
    }

    // 단자 좌표 계산
    function getTerminalPoint(symbol: any, side: TerminalSide) {
        const center = symbol.getCenterPoint();
        const w = symbol.width * (symbol.scaleX || 1);
        const h = symbol.height * (symbol.scaleY || 1);

        switch (side) {
            case 'left':
                return { x: center.x - w / 2 - 10, y: center.y };
            case 'right':
                return { x: center.x + w / 2 + 10, y: center.y };
            case 'top':
                return { x: center.x, y: center.y - h / 2 - 10 };
            case 'bottom':
                return { x: center.x, y: center.y + h / 2 + 10 };
            default:
                return { x: center.x, y: center.y };
        }
    }

    // 와이어 핸들 만들기
    function createWireHandle(wire: any) {
        const c = fabricRef.current;
        if (!c) return;
        const pts = wire.points as { x: number; y: number }[];
        if (!pts || pts.length < 5) return;

        const mid = pts[2];
        const handle = new fabric.Rect({
            left: mid.x,
            top: mid.y,
            width: 10,
            height: 10,
            fill: '#ff9900',
            originX: 'center',
            originY: 'center',
            hasControls: false,
            hasBorders: false,
        }) as any;

        handle._isWireHandle = true;
        handle._wireRef = wire;

        c.add(handle);
        const anyHandle = handle as any;
        if (typeof anyHandle.bringToFront === 'function') anyHandle.bringToFront();

        wire._handle = handle;
    }

    // 핸들 드래그 시 선도 같이
    function handleWireHandleMove(handle: any) {
        const c = fabricRef.current;
        if (!c) return;
        const wire: any = handle._wireRef;
        if (!wire) return;

        const meta = wire.meta as WireMeta;
        if (!meta) return;

        const fromObj = c.getObjects().find((o: any) => o.id === meta.from.objId);
        const toObj = c.getObjects().find((o: any) => o.id === meta.to.objId);
        if (!fromObj || !toObj) return;

        const A = getTerminalPoint(fromObj, meta.from.side);
        const B = getTerminalPoint(toObj, meta.to.side);

        // 그리드 스냅
        let snapX = Math.round((handle.left ?? A.x) / GRID) * GRID;
        let snapY = Math.round((handle.top ?? B.y) / GRID) * GRID;
        handle.left = snapX;
        handle.top = snapY;
        handle.setCoords();

        // 5점짜리 직각선
        const newPts = [
            { x: A.x, y: A.y },
            { x: snapX, y: A.y },
            { x: snapX, y: snapY },
            { x: B.x, y: snapY },
            { x: B.x, y: B.y },
        ];

        wire.set({ points: newPts } as any);
        wire.setCoords();
        wire._midOffsetX = snapX - A.x;
        wire._midOffsetY = snapY - A.y;

        c.requestRenderAll();
    }

    // 배선 만들기
    function makeWire(from: TerminalInfo, to: TerminalInfo) {
        const c = fabricRef.current;
        if (!c) return;

        const fromObj = c.getObjects().find((o: any) => o.id === from.objId);
        const toObj = c.getObjects().find((o: any) => o.id === to.objId);
        if (!fromObj || !toObj) return;

        const A = getTerminalPoint(fromObj, from.side);
        const B = getTerminalPoint(toObj, to.side);

        // 기본 직각 경로
        const pts = [
            { x: A.x, y: A.y },
            { x: A.x, y: A.y },
            { x: A.x, y: B.y },
            { x: B.x, y: B.y },
            { x: B.x, y: B.y },
        ];

        const wire = new fabric.Polyline(pts, {
            stroke: '#000',
            strokeWidth: 2,
            fill: '',
            selectable: false,
            evented: false,
            objectCaching: false,
        }) as any;

        wire.id = 'wire-' + Math.random().toString(36).slice(2);
        wire._isWire = true;
        wire.meta = { from, to } as WireMeta;
        wire._midOffsetX = 0;
        wire._midOffsetY = B.y - A.y;

        c.add(wire);
        createWireHandle(wire);

        terminalsRef.current.forEach((t) => {
            const anyTerm = t as any;
            if (typeof anyTerm.bringToFront === 'function') anyTerm.bringToFront();
        });

        wiresRef.current.push(wire);
        c.requestRenderAll();
    }

    // 오브젝트 이동 시 선/핸들 갱신
    function updateForObject(obj: any) {
        const c = fabricRef.current;
        if (!c) return;
        const id = obj.id;
        if (!id) return;

        // 단자
        terminalsRef.current.forEach((t: any) => {
            if (t._parentId === id) {
                const p = getTerminalPoint(obj, t._side);
                t.set({ left: p.x, top: p.y });
                t.setCoords();
            }
        });

        // 선
        wiresRef.current.forEach((w: any) => {
            const meta = w.meta as WireMeta;
            if (!meta) return;
            if (meta.from.objId !== id && meta.to.objId !== id) return;

            const fromObj = c.getObjects().find((o: any) => o.id === meta.from.objId);
            const toObj = c.getObjects().find((o: any) => o.id === meta.to.objId);
            if (!fromObj || !toObj) return;

            const A = getTerminalPoint(fromObj, meta.from.side);
            const B = getTerminalPoint(toObj, meta.to.side);

            const offX = typeof w._midOffsetX === 'number' ? w._midOffsetX : 0;
            const offY = typeof w._midOffsetY === 'number' ? w._midOffsetY : B.y - A.y;

            const midX = A.x + offX;
            const midY = A.y + offY;

            const pts = [
                { x: A.x, y: A.y },
                { x: midX, y: A.y },
                { x: midX, y: midY },
                { x: B.x, y: midY },
                { x: B.x, y: B.y },
            ];

            w.set({ points: pts } as any);
            w.setCoords();
            (w as any).dirty = true;

            if (w._handle) {
                w._handle.set({ left: midX, top: midY });
                w._handle.setCoords();
            }
        });

        c.requestRenderAll();
    }

    // 선택된 부품 속성 변경
    function updateSelectedProps(kind: 'name' | 'value', v: string) {
        setSelectedId((prevId) => {
            if (!prevId) return prevId;
            const c = fabricRef.current;
            if (!c) return prevId;
            const target = c.getObjects().find((o: any) => o.id === prevId) as any;
            if (!target) return prevId;

            target._props = target._props || {};
            target._props[kind] = v;

            if (kind === 'name' && typeof target._labelIndex === 'number') {
                const idx = target._labelIndex as number;
                const inner = target._objects?.[idx] as any;
                if (inner && inner.set) {
                    inner.set('text', v);
                    target.addWithUpdate && target.addWithUpdate();
                }
            }

            c.requestRenderAll();
            return prevId;
        });

        if (kind === 'name') setSelectedName(v);
        else setSelectedValue(v);
    }

    // 단자 숨김/보임
    function hideTerminals() {
        terminalsRef.current.forEach((t) => (t.visible = false));
        fabricRef.current?.requestRenderAll();
    }
    function showTerminals() {
        if (modeRef.current === 'wire') {
            terminalsRef.current.forEach((t) => (t.visible = true));
            fabricRef.current?.requestRenderAll();
        }
    }

    // 내보내기
    function exportSVG() {
        const c = fabricRef.current;
        if (!c) return;
        hideTerminals();
        const svg = c.toSVG();
        const blob = new Blob([svg], { type: 'image/svg+xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'schematic.svg';
        a.click();
        URL.revokeObjectURL(url);
        showTerminals();
    }

    function exportPNG() {
        const c = fabricRef.current;
        if (!c) return;
        hideTerminals();
        const dataURL = c.toDataURL({ format: 'png', multiplier: 2 });
        const a = document.createElement('a');
        a.href = dataURL;
        a.download = 'schematic.png';
        a.click();
        showTerminals();
    }

    function exportPDF() {
        const c = fabricRef.current;
        if (!c) return;
        hideTerminals();
        const dataURL = c.toDataURL({ format: 'png', multiplier: 2 });
        const pdf = new jsPDF({
            orientation: 'landscape',
            unit: 'px',
            format: [c.width || CANVAS_W, c.height || CANVAS_H],
        });
        pdf.addImage(dataURL, 'PNG', 0, 0, c.width || CANVAS_W, c.height || CANVAS_H);
        pdf.save('schematic.pdf');
        showTerminals();
    }

    // 저장/불러오기
    function saveJSON() {
        const c = fabricRef.current;
        if (!c) return;
        const json = (c as any).toJSON(['id', '_type', '_terminals', '_isTerminal', '_parentId', '_side', '_isWire', 'meta', '_props', '_labelIndex', '_midOffsetX', '_midOffsetY']);
        const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'schematic.json';
        a.click();
        URL.revokeObjectURL(url);
    }

    function loadJSON() {
        fileInputRef.current?.click();
    }

    function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            const c = fabricRef.current;
            if (!c) return;
            const json = ev.target?.result as string;
            c.loadFromJSON(json, () => {
                makeGrid(c);
                wiresRef.current = [];
                terminalsRef.current = [];
                c.getObjects().forEach((o: any) => {
                    if (o._isWire) {
                        wiresRef.current.push(o);
                        createWireHandle(o);
                    }
                    if (o._isTerminal) {
                        terminalsRef.current.push(o);
                        o.visible = modeRef.current === 'wire';
                    }
                });
                c.requestRenderAll();
            });
        };
        reader.readAsText(file);
        e.target.value = '';
    }

    return (
        <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr', gap: 12, padding: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h2 style={{ fontWeight: 700 }}>회로 도면</h2>

                <div>
                    <p style={{ fontWeight: 600, marginBottom: 6 }}>모드</p>
                    <button
                        onClick={() => setMode('select')}
                        style={{
                            padding: 6,
                            marginRight: 4,
                            background: mode === 'select' ? '#0b6bcb' : '#eee',
                            color: mode === 'select' ? '#fff' : '#000',
                        }}
                    >
                        선택
                    </button>
                    <button
                        onClick={() => setMode('wire')}
                        style={{
                            padding: 6,
                            background: mode === 'wire' ? '#0b6bcb' : '#eee',
                            color: mode === 'wire' ? '#fff' : '#000',
                        }}
                    >
                        배선
                    </button>
                </div>

                <div>
                    <p style={{ fontWeight: 600, marginBottom: 6 }}>부품 (10)</p>
                    <button onClick={addResistor} style={{ display: 'block', marginBottom: 4 }}>
                        Resistor
                    </button>
                    <button onClick={addCapacitor} style={{ display: 'block', marginBottom: 4 }}>
                        Capacitor
                    </button>
                    <button onClick={addInductor} style={{ display: 'block', marginBottom: 4 }}>
                        Inductor
                    </button>
                    <button onClick={addVcc} style={{ display: 'block', marginBottom: 4 }}>
                        VCC
                    </button>
                    <button onClick={addGnd} style={{ display: 'block', marginBottom: 4 }}>
                        GND
                    </button>
                    <button onClick={addDiode} style={{ display: 'block', marginBottom: 4 }}>
                        Diode
                    </button>
                    <button onClick={addLED} style={{ display: 'block', marginBottom: 4 }}>
                        LED
                    </button>
                    <button onClick={addNPN} style={{ display: 'block', marginBottom: 4 }}>
                        NPN Transistor
                    </button>
                    <button onClick={addOpamp} style={{ display: 'block', marginBottom: 4 }}>
                        Op-Amp
                    </button>
                    <button onClick={addConnector} style={{ display: 'block' }}>
                        Connector
                    </button>
                </div>

                <div>
                    <p style={{ fontWeight: 600, marginBottom: 6 }}>선택된 부품 속성</p>
                    {selectedId ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <label style={{ fontSize: 12 }}>이름</label>
                            <input value={selectedName} onChange={(e) => updateSelectedProps('name', e.target.value)} style={{ padding: 4, border: '1px solid #ccc', borderRadius: 4 }} />
                            <label style={{ fontSize: 12 }}>값</label>
                            <input value={selectedValue} onChange={(e) => updateSelectedProps('value', e.target.value)} style={{ padding: 4, border: '1px solid #ccc', borderRadius: 4 }} />
                        </div>
                    ) : (
                        <p style={{ fontSize: 12, color: '#666' }}>부품을 선택하면 여기서 이름/값을 바꿀 수 있어요.</p>
                    )}
                </div>

                <div>
                    <p style={{ fontWeight: 600, marginBottom: 6 }}>내보내기</p>
                    <button onClick={exportSVG} style={{ display: 'block', marginBottom: 4 }}>
                        SVG
                    </button>
                    <button onClick={exportPNG} style={{ display: 'block', marginBottom: 4 }}>
                        PNG
                    </button>
                    <button onClick={exportPDF} style={{ display: 'block' }}>
                        PDF
                    </button>
                </div>

                <div>
                    <p style={{ fontWeight: 600, marginBottom: 6 }}>저장</p>
                    <button onClick={saveJSON} style={{ display: 'block', marginBottom: 4 }}>
                        JSON 저장
                    </button>
                    <button onClick={loadJSON} style={{ display: 'block' }}>
                        JSON 불러오기
                    </button>
                    <input ref={fileInputRef} type="file" accept=".json" onChange={handleFile} style={{ display: 'none' }} />
                </div>

                <p style={{ fontSize: 12, color: '#666' }}>주황색 네모를 드래그하면 X,Y 둘 다 그리드에 맞춰서 이동하고, 선은 항상 직각(수평-수직)으로만 그려지게 했어요.</p>
            </div>

            <div style={{ border: '1px solid #ccc', background: '#fff' }}>
                <canvas ref={canvasRef} />
            </div>
        </div>
    );
}

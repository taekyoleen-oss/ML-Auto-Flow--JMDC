import React, {
  MouseEvent,
  TouchEvent,
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import {
  CanvasModule,
  ModuleStatus,
  Port,
  ModuleType,
  Connection,
} from "../types";
import {
  CheckCircleIcon,
  CogIcon,
  XCircleIcon,
  PlayIcon,
  XMarkIcon,
} from "./icons";
import { useTheme } from "../contexts/ThemeContext";

interface PortComponentProps {
  port: Port;
  isInput: boolean;
  moduleId: string;
  portRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  onStartConnection: (
    moduleId: string,
    portName: string,
    clientX: number,
    clientY: number,
    isInput: boolean
  ) => void;
  onStartSuggestion: (
    moduleId: string,
    portName: string,
    clientX: number,
    clientY: number,
    isInput: boolean
  ) => void;
  onEndConnection: (
    moduleId: string,
    portName: string,
    isInput: boolean
  ) => void;
  isTappedSource: boolean;
  onTapPort: (moduleId: string, portName: string, isInput: boolean) => void;
  cancelDragConnection: () => void;
  style: React.CSSProperties;
  dragConnection: {
    from: { moduleId: string; portName: string; isInput: boolean };
    to: { x: number; y: number };
  } | null;
  /** 드래그 중 이 포트가 호환되는 드롭 대상이면 true → 초록 강조 */
  isDropTarget?: boolean;
}

interface ModuleNodeProps {
  module: CanvasModule;
  isSelected: boolean;
  onDoubleClick: (id: string) => void;
  onDragStart: (moduleId: string, e: MouseEvent) => void;
  onTouchDragStart: (moduleId: string, e: TouchEvent) => void;
  portRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  onStartConnection: (
    moduleId: string,
    portName: string,
    clientX: number,
    clientY: number,
    isInput: boolean
  ) => void;
  onStartSuggestion: (
    moduleId: string,
    portName: string,
    clientX: number,
    clientY: number,
    isInput: boolean
  ) => void;
  onEndConnection: (
    moduleId: string,
    portName: string,
    isInput: boolean
  ) => void;
  /** 모듈 몸통 아무 곳에 드롭 시 가장 가까운 호환 포트로 스냅 연결 */
  onEndConnectionOnModule: (
    moduleId: string,
    clientX: number,
    clientY: number
  ) => void;
  /** 모듈에 마우스를 올려 일정 시간 대기하면 연결 안내 표시 */
  onShowGuide: (
    moduleId: string,
    rect: { left: number; top: number; right: number; bottom: number }
  ) => void;
  onHideGuide: (moduleId: string) => void;
  onViewDetails: (moduleId: string) => void;
  scale: number;
  onRunModule: (moduleId: string) => void;
  tappedSourcePort: { moduleId: string; portName: string } | null;
  onTapPort: (moduleId: string, portName: string, isInput: boolean) => void;
  cancelDragConnection: () => void;
  onDelete: (id: string) => void;
  onModuleNameChange: (id: string, newName: string) => void;
  isSuggestion: boolean;
  onAcceptSuggestion: () => void;
  dragConnection: {
    from: { moduleId: string; portName: string; isInput: boolean };
    to: { x: number; y: number };
  } | null;
  areUpstreamModulesReady: (
    moduleId: string,
    allModules: CanvasModule[],
    allConnections: Connection[]
  ) => boolean;
  allModules: CanvasModule[];
  allConnections: Connection[];
}

const statusStyles = {
  [ModuleStatus.Pending]: "border-gray-500",
  [ModuleStatus.Running]: "border-blue-500 animate-pulse",
  [ModuleStatus.Success]: "border-blue-500",
  [ModuleStatus.Error]: "border-red-500",
};

const statusDotColors = {
  [ModuleStatus.Pending]: "bg-gray-400",
  [ModuleStatus.Running]: "bg-blue-400 animate-pulse",
  [ModuleStatus.Success]: "bg-green-400",
  [ModuleStatus.Error]: "bg-red-400",
};

const statusIcons = {
  [ModuleStatus.Pending]: <CogIcon className="w-4 h-4 text-gray-700 dark:text-gray-300" />,
  [ModuleStatus.Running]: (
    <CogIcon className="w-4 h-4 text-blue-400 animate-spin" />
  ),
  [ModuleStatus.Success]: (
    <CheckCircleIcon className="w-4 h-4 text-green-400" />
  ),
  [ModuleStatus.Error]: <XCircleIcon className="w-4 h-4 text-red-400" />,
};

const PortComponent: React.FC<PortComponentProps> = ({
  port,
  isInput,
  moduleId,
  portRefs,
  onStartConnection,
  onStartSuggestion,
  onEndConnection,
  isTappedSource,
  onTapPort,
  cancelDragConnection,
  style,
  dragConnection,
  isDropTarget,
}) => {
  const touchStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    isDragging: boolean;
  } | null>(null);
  const mouseDragStartRef = useRef<{
    x: number;
    y: number;
    isDragging: boolean;
  } | null>(null);
  const DRAG_THRESHOLD = 8; // pixels for drag detection

  const handleWindowMouseMove = useCallback(
    (e: globalThis.MouseEvent) => {
      if (!mouseDragStartRef.current) return;
      const dx = Math.abs(e.clientX - mouseDragStartRef.current.x);
      const dy = Math.abs(e.clientY - mouseDragStartRef.current.y);
      if (
        !mouseDragStartRef.current.isDragging &&
        (dx > DRAG_THRESHOLD || dy > DRAG_THRESHOLD)
      ) {
        mouseDragStartRef.current.isDragging = true;
        // Start the connection visually only when dragging starts
        onStartConnection(moduleId, port.name, e.clientX, e.clientY, isInput);
      }
      if (mouseDragStartRef.current.isDragging) {
        // Update connection line while dragging
        onStartConnection(moduleId, port.name, e.clientX, e.clientY, isInput);
      }
    },
    [moduleId, port.name, isInput, onStartConnection]
  );

  const handleWindowMouseUp = useCallback(
    (e: globalThis.MouseEvent) => {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      if (!mouseDragStartRef.current?.isDragging) {
        cancelDragConnection();
      }
      mouseDragStartRef.current = null;
    },
    [handleWindowMouseMove, cancelDragConnection]
  );

  useEffect(() => {
    // This effect cleans up listeners if the drag is cancelled from outside (e.g., dropping on canvas)
    if (mouseDragStartRef.current && dragConnection === null) {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      mouseDragStartRef.current = null;
    }
  }, [dragConnection, handleWindowMouseMove, handleWindowMouseUp]);

  const handleMouseDown = (e: MouseEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;

    mouseDragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      isDragging: false,
    };
    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);

    if (e.ctrlKey || e.metaKey) {
      onStartSuggestion(moduleId, port.name, e.clientX, e.clientY, isInput);
    }
  };

  const handlePortMouseUp = (e: MouseEvent) => {
    e.stopPropagation();
    const wasTap =
      mouseDragStartRef.current && !mouseDragStartRef.current.isDragging;

    if (wasTap) {
      onTapPort(moduleId, port.name, isInput);
    } else {
      onEndConnection(moduleId, port.name, isInput);
    }
    handleWindowMouseUp(e.nativeEvent);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
      isDragging: false,
    };

    const handleWindowTouchMove = (moveEvent: globalThis.TouchEvent) => {
      if (!touchStartRef.current) return;
      const currentTouch = moveEvent.touches[0];
      const dx = Math.abs(currentTouch.clientX - touchStartRef.current.x);
      const dy = Math.abs(currentTouch.clientY - touchStartRef.current.y);

      if (
        !touchStartRef.current.isDragging &&
        (dx > DRAG_THRESHOLD || dy > DRAG_THRESHOLD)
      ) {
        touchStartRef.current.isDragging = true;
      }

      if (touchStartRef.current.isDragging) {
        moveEvent.preventDefault();
        onStartConnection(
          moduleId,
          port.name,
          currentTouch.clientX,
          currentTouch.clientY,
          isInput
        );
      }
    };

    const handleWindowTouchEnd = (endEvent: globalThis.TouchEvent) => {
      window.removeEventListener("touchmove", handleWindowTouchMove);
      window.removeEventListener("touchend", handleWindowTouchEnd);

      if (touchStartRef.current && !touchStartRef.current.isDragging) {
        onTapPort(moduleId, port.name, isInput);
      }
      // The drop target's touchend or the canvas's touchend will cancel the connection line
      touchStartRef.current = null;
    };

    window.addEventListener("touchmove", handleWindowTouchMove, {
      passive: false,
    });
    window.addEventListener("touchend", handleWindowTouchEnd, { once: true });
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    e.stopPropagation();
    onEndConnection(moduleId, port.name, isInput);
  };

  // 포트를 조금 더 크고 뚜렷하게(w-[18px]) + 호버/드롭대상 시 확대·강조로
  // 마우스 연결을 쉽게. 드래그 중 호환 포트는 초록으로 펄스 강조된다.
  const portDotClasses = `w-[18px] h-[18px] rounded-full border-2 cursor-crosshair z-10 transition-all shadow-sm
                           ${
                             isTappedSource
                               ? "bg-red-500 border-red-400 ring-2 ring-red-300 scale-110"
                               : isDropTarget
                               ? "bg-green-500 border-green-200 ring-2 ring-green-300 scale-125 animate-pulse"
                               : "bg-gray-600 border-gray-300 hover:bg-blue-500 hover:scale-125"
                           }`;

  const portRefCallback = (el: HTMLDivElement | null) => {
    const key = `${moduleId}-${port.name}-${isInput ? "in" : "out"}`;
    if (el) {
      portRefs.current.set(key, el);
    } else {
      portRefs.current.delete(key);
    }
  };

  return (
    <div
      style={style}
      className="relative flex items-center justify-center"
    >
      {/* Enlarged invisible touch target for mobile */}
      <div
        className="absolute inset-0 -m-3"
        onMouseDown={handleMouseDown}
        onMouseUp={handlePortMouseUp}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      />
      <div
        ref={portRefCallback}
        className={portDotClasses}
        onMouseDown={handleMouseDown}
        onMouseUp={handlePortMouseUp}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      />
    </div>
  );
};

const noRunButtonTypes = [
  ModuleType.LinearRegression,
  ModuleType.LogisticRegression,
  ModuleType.PoissonRegression,
  ModuleType.NegativeBinomialRegression,
  ModuleType.OLSModel,
  ModuleType.LogisticModel,
  ModuleType.PoissonModel,
  ModuleType.QuasiPoissonModel,
  ModuleType.NegativeBinomialModel,
  ModuleType.DecisionTree,
  ModuleType.RandomForest,
  ModuleType.GradientBoosting,
  ModuleType.NeuralNetwork,
  ModuleType.SVM,
  ModuleType.LDA,
  ModuleType.NaiveBayes,
  ModuleType.KNN,
  ModuleType.KMeans,
  ModuleType.PrincipalComponentAnalysis,
  ModuleType.DBSCAN,
  ModuleType.HierarchicalClustering,
  ModuleType.StatModels,
  // Deprecated
  ModuleType.LogisticTradition,
];

export const ComponentRenderer: React.FC<ModuleNodeProps> = ({
  module,
  isSelected,
  onDoubleClick,
  onDragStart,
  onTouchDragStart,
  portRefs,
  onStartConnection,
  onStartSuggestion,
  onEndConnection,
  onEndConnectionOnModule,
  onShowGuide,
  onHideGuide,
  onViewDetails,
  scale,
  onRunModule,
  tappedSourcePort,
  onTapPort,
  cancelDragConnection,
  onDelete,
  onModuleNameChange,
  isSuggestion,
  onAcceptSuggestion,
  dragConnection,
  areUpstreamModulesReady,
  allModules,
  allConnections,
}) => {
  const { theme } = useTheme();
  const isDraggingRef = useRef(false);
  const lastTapRef = useRef(0);
  const guideTimerRef = useRef<number | null>(null);

  // 드래그 중: 이 모듈이 호환 드롭 대상인지, 어느 방향(입력/출력) 포트가
  // 대상인지 계산 → 몸통 초록 링 + 해당 포트 강조에 사용.
  const dropInfo = useMemo(() => {
    if (
      isSuggestion ||
      !dragConnection ||
      dragConnection.from.moduleId === module.id
    )
      return null;
    const srcMod = allModules.find(
      (m) => m.id === dragConnection.from.moduleId
    );
    if (!srcMod) return null;
    const srcPort = (
      dragConnection.from.isInput ? srcMod.inputs : srcMod.outputs
    ).find((p) => p.name === dragConnection.from.portName);
    if (!srcPort) return null;
    // 출력에서 시작 → 입력에 드롭, 입력에서 시작 → 출력에 드롭
    const dropOnIsInput = !dragConnection.from.isInput;
    const candidates = dropOnIsInput ? module.inputs : module.outputs;
    const hasCompat = candidates.some((p) => p.type === srcPort.type);
    return { dropOnIsInput, srcType: srcPort.type, hasCompat };
  }, [isSuggestion, dragConnection, module, allModules]);

  const clearGuideTimer = () => {
    if (guideTimerRef.current !== null) {
      clearTimeout(guideTimerRef.current);
      guideTimerRef.current = null;
    }
  };

  // 마우스를 모듈 위에 올리고 움직이지 않고 기다리면(약 550ms) 연결 안내 표시.
  const handleModuleMouseEnter = (e: MouseEvent) => {
    if (isSuggestion || dragConnection) return;
    const el = e.currentTarget as HTMLElement;
    clearGuideTimer();
    guideTimerRef.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      onShowGuide(module.id, {
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      });
    }, 1200);
  };

  const handleModuleMouseLeave = () => {
    clearGuideTimer();
    onHideGuide(module.id);
  };

  // 모듈 몸통 아무 곳에 드롭 → Canvas가 가장 가까운 호환 포트로 스냅 연결.
  // (포트 위 드롭은 PortComponent가 stopPropagation으로 먼저 처리)
  const handleModuleMouseUp = (e: MouseEvent) => {
    if (isSuggestion) return;
    onEndConnectionOnModule(module.id, e.clientX, e.clientY);
  };

  useEffect(() => () => clearGuideTimer(), []);

  const handleDelete = (e: MouseEvent | TouchEvent) => {
    e.stopPropagation();
    onDelete(module.id);
  };

  const handleMouseDown = (e: MouseEvent) => {
    // 드래그(이동) 시작 시 대기 중이던 안내 타이머·표시 제거
    clearGuideTimer();
    onHideGuide(module.id);
    if (isSuggestion) {
      e.stopPropagation();
      onAcceptSuggestion();
      return;
    }
    e.stopPropagation();
    onDragStart(module.id, e);
  };

  const handleDoubleClick = (e: MouseEvent) => {
    if (isSuggestion) return;
    e.stopPropagation();
    onDoubleClick(module.id);
  };

  const handleTouchStart = (e: TouchEvent) => {
    if (isSuggestion) {
      e.stopPropagation();
      try {
        e.preventDefault();
      } catch (err) {
        // Ignore preventDefault errors in passive listeners
      }
      onAcceptSuggestion();
      return;
    }
    e.stopPropagation();
    const now = Date.now();
    const DOUBLE_TAP_DELAY = 300;

    if (now - lastTapRef.current < DOUBLE_TAP_DELAY) {
      // Double tap detected
      lastTapRef.current = 0; // Reset tap timer
      try {
        e.preventDefault(); // Prevent zoom
      } catch (err) {
        // Ignore preventDefault errors in passive listeners
      }
      onDoubleClick(module.id);
      return; // Prevent starting a drag
    }

    lastTapRef.current = now;

    onTouchDragStart(module.id, e);
  };

  const { position, status } = module;
  // 볼 결과가 있을 때만 「결과 보기」(모델 정의 모듈은 성공해도 보여 줄 결과 창이 없다)
  const hasResult =
    status === ModuleStatus.Success &&
    !!module.outputData &&
    (module.outputData as any).type !== "ModelDefinitionOutput";
  const isRunnable =
    !noRunButtonTypes.includes(module.type) &&
    areUpstreamModulesReady(module.id, allModules, allConnections);
  const getBackgroundColor = () => {
    if (theme === "light") {
      if (status === ModuleStatus.Success) {
        return "bg-blue-100";
      } else if (status === ModuleStatus.Pending && isRunnable) {
        return "bg-green-100";
      }
      return "bg-white";
    } else {
      if (status === ModuleStatus.Success) {
        return "bg-blue-900/50";
      } else if (status === ModuleStatus.Pending && isRunnable) {
        return "bg-green-900/30";
      }
      return "bg-gray-800";
    }
  };
  const getBorderColor = () => {
    if (status === ModuleStatus.Success) {
      return "border-blue-500";
    } else if (status === ModuleStatus.Pending && isRunnable) {
      return "border-green-600";
    }
    return statusStyles[status];
  };
  const suggestionClasses = isSuggestion
    ? "opacity-70 border-dashed border-purple-500 animate-pulse"
    : "";
  const ringOffset =
    theme === "light" ? "ring-offset-white" : "ring-offset-gray-900";
  // 드래그 중 호환 드롭 대상이면 초록 링을 우선 표시(선택 링보다 우선).
  const selectionRing = isSelected
    ? `ring-2 ring-offset-2 ${ringOffset} ring-blue-500`
    : "";
  const dropRing = dropInfo?.hasCompat
    ? `ring-2 ring-offset-2 ${ringOffset} ring-green-400`
    : "";
  const wrapperClasses = `absolute w-48 ${getBackgroundColor()} ${getBorderColor()} border-2 rounded-lg shadow-lg flex flex-col ${
    isSuggestion ? "cursor-pointer" : "cursor-move"
  } ${dropRing || selectionRing} ${suggestionClasses}`;

  const componentStyle: React.CSSProperties = {
    transform: `translate(${position.x}px, ${position.y}px)`,
    userSelect: "none",
  };

  // Helper function to determine port position
  const getInputPortStyle = (
    port: Port,
    index: number,
    total: number
  ): React.CSSProperties => {
    // Default: all input ports on left side, vertically distributed
    return {
      position: "absolute",
      left: "-9px",
      top: `${((index + 1) * 100) / (total + 1)}%`,
      transform: "translateY(-50%)",
    };
  };

  const getOutputPortStyle = (
    port: Port,
    index: number,
    total: number
  ): React.CSSProperties => {
    // All output ports on right side, vertically distributed
    return {
      position: "absolute",
      right: "-9px",
      top: `${((index + 1) * 100) / (total + 1)}%`,
      transform: "translateY(-50%)",
    };
  };

  return (
    <div
      style={componentStyle}
      className={wrapperClasses}
      onMouseDown={handleMouseDown}
      onMouseUp={handleModuleMouseUp}
      onMouseEnter={handleModuleMouseEnter}
      onMouseLeave={handleModuleMouseLeave}
      onDoubleClick={handleDoubleClick}
      onTouchStart={handleTouchStart}
    >
      {/* Ports are now absolutely positioned relative to the main wrapper */}
      {module.inputs.map((port, index) => {
        const total = module.inputs.length;
        const style = getInputPortStyle(port, index, total);
        return (
          <PortComponent
            key={port.name}
            port={port}
            isInput={true}
            moduleId={module.id}
            portRefs={portRefs}
            onStartConnection={onStartConnection}
            onEndConnection={onEndConnection}
            isTappedSource={
              tappedSourcePort?.moduleId === module.id &&
              tappedSourcePort.portName === port.name
            }
            onTapPort={onTapPort}
            cancelDragConnection={cancelDragConnection}
            style={style}
            onStartSuggestion={onStartSuggestion}
            dragConnection={dragConnection}
            isDropTarget={
              !!dropInfo &&
              dropInfo.dropOnIsInput &&
              port.type === dropInfo.srcType
            }
          />
        );
      })}

      {isSelected && !isSuggestion && (
        <button
          onClick={handleDelete}
          onTouchEnd={handleDelete}
          className={`absolute -top-2 -right-2 z-20 p-0.5 rounded-full transition-colors ${
            theme === "light"
              ? "bg-gray-300 text-gray-700 hover:bg-red-500 hover:text-white"
              : "bg-gray-700 text-gray-300 hover:bg-red-600 hover:text-white"
          }`}
          title="모듈 삭제"
          aria-label="Delete Module"
        >
          <XMarkIcon className="w-3.5 h-3.5" />
        </button>
      )}

      <div
        className={`module-header px-3 py-1 ${
          theme === "light" ? "bg-gray-200" : "bg-gray-700"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 truncate">
            <span
              className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${statusDotColors[status]}`}
              title={`Status: ${status}`}
            ></span>
            <span
              className={`font-bold text-lg truncate ${
                theme === "light" ? "text-gray-900" : "text-white"
              }`}
              title={module.name}
            >
              {module.name}
            </span>
          </div>
          {statusIcons[status]}
        </div>
      </div>

      <div className="flex-grow flex items-center justify-center px-2 py-6 relative">
        {isSuggestion ? (
          <div className="text-center">
            <p
              className={`text-xs font-semibold ${
                theme === "light" ? "text-purple-700" : "text-purple-300"
              }`}
            >
              AI Suggestion
            </p>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onAcceptSuggestion();
              }}
              className="mt-2 px-2 py-1 text-xs bg-purple-600 hover:bg-purple-500 rounded text-white"
            >
              Accept
            </button>
          </div>
        ) : (
          <>
            {!noRunButtonTypes.includes(module.type) &&
              (() => {
                const canRun = areUpstreamModulesReady(
                  module.id,
                  allModules,
                  allConnections
                );
                const getRunButtonColor = () => {
                  if (status === ModuleStatus.Success) {
                    return theme === "light"
                      ? "text-green-600"
                      : "text-green-500";
                  } else if (status === ModuleStatus.Pending && canRun) {
                    return theme === "light"
                      ? "text-blue-600"
                      : "text-blue-500";
                  } else {
                    return theme === "light"
                      ? "text-gray-700"
                      : "text-gray-300";
                  }
                };
                const buttonColor = getRunButtonColor();
                const isDisabled = !canRun && status !== ModuleStatus.Success;
                const buttonBg =
                  theme === "light"
                    ? isDisabled
                      ? "bg-gray-300 border-2 border-gray-400"
                      : "bg-green-500 border-2 border-green-600 hover:bg-green-600 shadow-md"
                    : isDisabled
                    ? "bg-gray-800 border-2 border-gray-600"
                    : "bg-green-600 border-2 border-green-500 hover:bg-green-500 shadow-md";
                return (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRunModule(module.id);
                    }}
                    disabled={isDisabled}
                    className={`absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full transition-all z-10 ${
                      isDisabled
                        ? `${buttonBg} ${buttonColor} cursor-not-allowed opacity-50`
                        : `${buttonBg} text-white hover:scale-110`
                    }`}
                    title={
                      canRun
                        ? "이 모듈 실행"
                        : "상위 모듈을 먼저 실행해주세요"
                    }
                  >
                    <PlayIcon className="w-6 h-6" />
                  </button>
                );
              })()}
            <button
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                console.log(
                  "View Details button clicked for module:",
                  module.id,
                  module.name,
                  "status:",
                  module.status,
                  "outputData:",
                  module.outputData
                );
                onViewDetails(module.id);
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                e.preventDefault();
                if (hasResult) {
                  console.log(
                    "View Details button touched for module:",
                    module.id,
                    module.name,
                    "status:",
                    module.status,
                    "outputData:",
                    module.outputData
                  );
                  onViewDetails(module.id);
                }
              }}
              className={`text-xs disabled:cursor-not-allowed ${
                theme === "light"
                  ? "text-gray-900 hover:text-black disabled:text-gray-800"
                  : "text-white hover:text-white disabled:text-gray-300"
              }`}
              disabled={!hasResult}
            >
              {hasResult ? "결과 보기" : module.status}
            </button>
            {module.status === ModuleStatus.Success && module.executionTime !== undefined && (
              <span className={`text-[10px] mt-0.5 ${theme === 'light' ? 'text-gray-700' : 'text-gray-300'}`}>
                {module.executionTime < 1000
                  ? `${module.executionTime}ms`
                  : `${(module.executionTime / 1000).toFixed(1)}s`}
              </span>
            )}
          </>
        )}
      </div>

      {/* 모듈 메모 미리보기 */}
      {module.notes && (
        <div
          className={`mx-2 mb-2 px-2 py-1 rounded text-[10px] leading-snug border-l-2 truncate ${
            theme === 'light'
              ? 'bg-yellow-50 border-yellow-300 text-gray-600'
              : 'bg-yellow-900/20 border-yellow-600 text-gray-200'
          }`}
          title={module.notes}
        >
          📝 {module.notes}
        </div>
      )}

      {module.outputs.map((port, index) => {
        const total = module.outputs.length;
        const style = getOutputPortStyle(port, index, total);
        return (
          <PortComponent
            key={port.name}
            port={port}
            isInput={false}
            moduleId={module.id}
            portRefs={portRefs}
            onStartConnection={onStartConnection}
            onEndConnection={onEndConnection}
            isTappedSource={
              tappedSourcePort?.moduleId === module.id &&
              tappedSourcePort.portName === port.name
            }
            onTapPort={onTapPort}
            cancelDragConnection={cancelDragConnection}
            style={style}
            onStartSuggestion={onStartSuggestion}
            dragConnection={dragConnection}
            isDropTarget={
              !!dropInfo &&
              !dropInfo.dropOnIsInput &&
              port.type === dropInfo.srcType
            }
          />
        );
      })}
    </div>
  );
};

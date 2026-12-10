import { CanvasModule, Connection } from "./types";

/**
 * JS 값을 유효한 Python 리터럴 문자열로 변환한다(재귀).
 * 객체/배열을 JSON.stringify로 직렬화하면 JS 불리언(true/false)·null이 그대로 들어가
 * Python에서 NameError가 발생한다. 외부 Python에서 바로 실행 가능하도록 True/False/None으로 변환한다.
 */
const toPyLiteral = (v: any): string => {
  if (v === null || v === undefined) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "None";
  if (typeof v === "string") return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  if (Array.isArray(v)) return `[${v.map(toPyLiteral).join(", ")}]`;
  if (typeof v === "object")
    return `{${Object.entries(v)
      .map(([k, val]) => `${toPyLiteral(String(k))}: ${toPyLiteral(val)}`)
      .join(", ")}}`;
  return "None";
};

const replacePlaceholders = (
  template: string,
  params: Record<string, any>
): string => {
  let code = template;
  for (const key in params) {
    const placeholder = new RegExp(`{${key}}`, "g");
    let value = params[key];
    // Stringify only if it's not already a string that looks like code
    if (value === null || value === undefined) {
      value = "None";
    } else if (typeof value === "boolean") {
      value = value ? "True" : "False"; // Python boolean
    } else if (typeof value === "object") {
      // 객체/배열은 Python 리터럴(dict/list)로 변환 — JSON.stringify의 JS 불리언/널 문제 방지
      value = toPyLiteral(value);
    } else if (typeof value !== "string" || !isNaN(Number(value))) {
      value = JSON.stringify(value);
    } else {
      value = `'${value}'`; // Wrap strings in quotes for Python
    }
    code = code.replace(placeholder, value);
  }
  return code;
};

/**
 * columnSelections에서 "현재 입력 데이터에 없는 컬럼"을 제거한 파라미터를 돌려준다.
 * 데이터 소스를 바꾸거나 인코딩이 교정되면 예전 컬럼 키가 파라미터에 그대로 남아
 * 내보낸 코드에 죽은(깨진) 컬럼명이 찍힌다. 상류 컬럼을 알 수 있을 때만 정리하고,
 * 알 수 없으면(=모듈 미실행/픽스처) 원본을 그대로 반환한다 → 기존 출력 불변.
 */
const withPrunedColumnSelections = (
  module: CanvasModule,
  allModules?: CanvasModule[],
  connections?: Connection[]
): Record<string, any> => {
  const params = module.parameters || {};
  const sel = params.columnSelections;
  if (!sel || typeof sel !== "object") return params;

  const inbound = (connections || []).filter((c) => c.to.moduleId === module.id);
  const conn = inbound.find((c) => c.to.portName === "data_in") || inbound[0];
  const source = conn && (allModules || []).find((m) => m.id === conn.from.moduleId);
  const cols = (source?.outputData as any)?.columns;
  if (!Array.isArray(cols) || cols.length === 0) return params;

  const names = new Set(
    cols.map((c: any) => (typeof c === "string" ? c : c?.name))
  );
  const kept = Object.entries(sel).filter(([col]) => names.has(col));
  if (kept.length === Object.keys(sel).length) return params;
  return { ...params, columnSelections: Object.fromEntries(kept) };
};

const templates: Record<string, string> = {
  LoadData: `
import pandas as pd

# CSV 파일을 불러와서 DataFrame으로 반환합니다.
# Parameters from UI
file_path = {source}

# Execution
dataframe = pd.read_csv(file_path)
`,

  Statistics: `
import pandas as pd
import numpy as np
import seaborn as sns
import matplotlib.pyplot as plt

def analyze_statistics(df: pd.DataFrame):
    """
    데이터프레임에 대한 기술 통계량과 상관관계 분석을 수행합니다.
    """
    print("=" * 60)
    print("기술 통계량 분석")
    print("=" * 60)
    
    # 기술 통계량
    desc_stats = df.describe()
    print(desc_stats)
    
    # 결측치 정보
    print("\\n결측치 정보:")
    print(df.isnull().sum())
    
    # 상관관계 분석
    print("\\n" + "=" * 60)
    print("상관관계 행렬")
    print("=" * 60)
    numeric_df = df.select_dtypes(include=[np.number])
    if len(numeric_df.columns) > 0:
        corr_matrix = numeric_df.corr()
        print(corr_matrix)
        
        # 상관관계 히트맵 시각화
        if len(numeric_df.columns) > 1:
            plt.figure(figsize=(12, 10))
            sns.heatmap(corr_matrix, annot=True, cmap='coolwarm', fmt=".2f", center=0)
            plt.title('상관관계 히트맵')
            plt.tight_layout()
            plt.show()
    else:
        print("수치형 컬럼이 없어 상관관계 분석을 수행할 수 없습니다.")
        corr_matrix = None
    
    return desc_stats, corr_matrix

# Assuming 'dataframe' is passed from the previous step
# Execution
# descriptive_statistics, correlation_matrix = analyze_statistics(dataframe)
`,

  SelectData: `
import pandas as pd

def select_data(df: pd.DataFrame, columns: list):
    """
    지정된 컬럼만 선택합니다.
    """
    if not columns:  # 선택이 비어 있으면 전체 컬럼을 통과시킨다 (빈 선택 = passthrough)
        columns = list(df.columns)
    print(f"컬럼 선택: {columns}")
    selected_df = df[columns].copy()
    print(f"선택 완료. Shape: {selected_df.shape}")
    return selected_df

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
# columnSelections is a dict: {column_name: {selected: bool, type: str}}
column_selections = {columnSelections}
selected_columns = [col for col, sel in column_selections.items() if sel.get('selected', True)]

# Execution
# selected_data = select_data(dataframe, selected_columns)
`,
  DataFiltering: `
import pandas as pd
import numpy as np

def filter_data(df: pd.DataFrame, filter_type: str, conditions: list, logical_operator: str = "AND"):
    """
    데이터프레임을 필터링합니다.
    
    Parameters:
    -----------
    df : pd.DataFrame
        필터링할 데이터프레임
    filter_type : str
        필터링 타입: "row" (행 필터링) 또는 "column" (열 필터링)
    conditions : list
        필터링 조건 리스트: [{"column": str, "operator": str, "value": any}, ...]
    logical_operator : str
        조건 간 논리 연산자: "AND" 또는 "OR"
    
    Returns:
    --------
    pd.DataFrame
        필터링된 데이터프레임
    """
    print(f"필터링 타입: {filter_type}")
    print(f"조건 개수: {len(conditions)}")
    print(f"논리 연산자: {logical_operator}")
    
    if filter_type == "row":
        # 행 필터링
        if not conditions or len(conditions) == 0:
            print("경고: 조건이 없어 원본 데이터를 반환합니다.")
            return df.copy()
        
        # 각 조건에 대한 마스크 생성
        masks = []
        for i, condition in enumerate(conditions):
            column = condition.get("column", "")
            operator = condition.get("operator", "==")
            value = condition.get("value", "")
            
            if not column or column not in df.columns:
                print(f"경고: 조건 {i+1}의 컬럼 '{column}'이 데이터프레임에 없습니다. 건너뜁니다.")
                continue
            
            try:
                # 값 타입 변환 시도
                col_type = df[column].dtype
                if col_type in [np.int64, np.float64] and value != "":
                    try:
                        if "." in str(value):
                            value = float(value)
                        else:
                            value = int(value)
                    except:
                        pass  # 문자열로 유지
                
                # 연산자에 따라 마스크 생성
                if operator == "==":
                    mask = df[column] == value
                elif operator == "!=":
                    mask = df[column] != value
                elif operator == ">":
                    mask = df[column] > value
                elif operator == "<":
                    mask = df[column] < value
                elif operator == ">=":
                    mask = df[column] >= value
                elif operator == "<=":
                    mask = df[column] <= value
                elif operator == "quantile_above":
                    # value(0~1 분위수) '이상'만 유지 → 하위 꼬리 제거(이상치 트리밍, 결정적)
                    mask = df[column] >= df[column].quantile(float(value))
                elif operator == "quantile_below":
                    # value(0~1 분위수) '이하'만 유지 → 상위 꼬리 제거(이상치 트리밍, 결정적)
                    mask = df[column] <= df[column].quantile(float(value))
                elif operator == "contains":
                    mask = df[column].astype(str).str.contains(str(value), na=False, case=False)
                elif operator == "not_contains":
                    mask = ~df[column].astype(str).str.contains(str(value), na=False, case=False)
                elif operator == "is_null":
                    mask = df[column].isnull()
                elif operator == "is_not_null":
                    mask = df[column].notnull()
                else:
                    print(f"경고: 알 수 없는 연산자 '{operator}'. 건너뜁니다.")
                    continue
                
                masks.append(mask)
                print(f"조건 {i+1}: {column} {operator} {value} - {mask.sum()}개 행 일치")
            except Exception as e:
                print(f"경고: 조건 {i+1} 처리 중 오류 발생: {e}. 건너뜁니다.")
                continue
        
        if not masks:
            print("경고: 유효한 조건이 없어 원본 데이터를 반환합니다.")
            return df.copy()
        
        # 논리 연산자에 따라 마스크 결합
        if logical_operator == "AND":
            final_mask = masks[0]
            for mask in masks[1:]:
                final_mask = final_mask & mask
        else:  # OR
            final_mask = masks[0]
            for mask in masks[1:]:
                final_mask = final_mask | mask
        
        filtered_df = df[final_mask].copy()
        print(f"필터링 완료. {len(df)} -> {len(filtered_df)} 행")
        return filtered_df
    
    elif filter_type == "column":
        # 열 필터링 (조건에 맞는 열만 선택)
        if not conditions or len(conditions) == 0:
            print("경고: 조건이 없어 원본 데이터를 반환합니다.")
            return df.copy()
        
        columns_to_keep = []
        for i, condition in enumerate(conditions):
            column = condition.get("column", "")
            operator = condition.get("operator", "==")
            value = condition.get("value", "")
            
            if not column:
                continue
            
            # 열이 존재하는지 확인
            if column not in df.columns:
                print(f"경고: 조건 {i+1}의 컬럼 '{column}'이 데이터프레임에 없습니다. 건너뜁니다.")
                continue
            
            try:
                # 열의 값에 대한 조건 확인
                col_values = df[column]
                col_type = col_values.dtype
                
                # 값 타입 변환 시도
                if col_type in [np.int64, np.float64] and value != "":
                    try:
                        if "." in str(value):
                            value = float(value)
                        else:
                            value = int(value)
                    except:
                        pass
                
                # 연산자에 따라 조건 확인
                if operator == "==":
                    matches = (col_values == value).any()
                elif operator == "!=":
                    matches = (col_values != value).any()
                elif operator == ">":
                    matches = (col_values > value).any()
                elif operator == "<":
                    matches = (col_values < value).any()
                elif operator == ">=":
                    matches = (col_values >= value).any()
                elif operator == "<=":
                    matches = (col_values <= value).any()
                elif operator == "contains":
                    matches = col_values.astype(str).str.contains(str(value), na=False, case=False).any()
                elif operator == "not_contains":
                    matches = (~col_values.astype(str).str.contains(str(value), na=False, case=False)).any()
                elif operator == "is_null":
                    matches = col_values.isnull().any()
                elif operator == "is_not_null":
                    matches = col_values.notnull().any()
                else:
                    print(f"경고: 알 수 없는 연산자 '{operator}'. 건너뜁니다.")
                    continue
                
                if matches:
                    columns_to_keep.append(column)
                    print(f"조건 {i+1}: {column} {operator} {value} - 일치하여 열 유지")
            except Exception as e:
                print(f"경고: 조건 {i+1} 처리 중 오류 발생: {e}. 건너뜁니다.")
                continue
        
        if logical_operator == "AND":
            # AND: 모든 조건을 만족하는 열만 유지
            if len(columns_to_keep) == len(conditions):
                filtered_df = df[columns_to_keep].copy()
            else:
                print("경고: 모든 조건을 만족하는 열이 없어 빈 데이터프레임을 반환합니다.")
                filtered_df = pd.DataFrame()
        else:  # OR
            # OR: 하나라도 조건을 만족하는 열 유지
            if columns_to_keep:
                filtered_df = df[columns_to_keep].copy()
            else:
                print("경고: 조건을 만족하는 열이 없어 빈 데이터프레임을 반환합니다.")
                filtered_df = pd.DataFrame()
        
        print(f"필터링 완료. {len(df.columns)} -> {len(filtered_df.columns)} 열")
        return filtered_df
    
    else:
        print(f"경고: 알 수 없는 필터 타입 '{filter_type}'. 원본 데이터를 반환합니다.")
        return df.copy()

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
p_filter_type = {filter_type}
p_conditions = {conditions}
p_logical_operator = {logical_operator}

# Execution
# filtered_data = filter_data(dataframe, p_filter_type, p_conditions, p_logical_operator)
`,
  HandleMissingValues: `
import pandas as pd
import numpy as np
from sklearn.impute import SimpleImputer, KNNImputer

def handle_missing_values(df: pd.DataFrame, method: str = 'remove_row', 
                         strategy: str = 'mean', columns: list = None,
                         n_neighbors: int = 5):
    """
    결측치를 처리합니다.
    """
    print(f"결측치 처리 방법: {method}")
    df_processed = df.copy()
    
    if method == 'remove_row':
        original_shape = df_processed.shape
        df_processed = df_processed.dropna()
        print(f"행 제거 완료. {original_shape[0]} -> {df_processed.shape[0]} 행")
    
    elif method == 'impute':
        cols_to_impute = columns if columns else df_processed.select_dtypes(include=[np.number]).columns.tolist()
        
        for col in cols_to_impute:
            if col not in df_processed.columns:
                continue
            if df_processed[col].isnull().any():
                if strategy == 'mean':
                    fill_value = df_processed[col].mean()
                elif strategy == 'median':
                    fill_value = df_processed[col].median()
                elif strategy == 'mode':
                    fill_value = df_processed[col].mode()[0] if not df_processed[col].mode().empty else 0
                else:
                    fill_value = df_processed[col].mean()
                
                df_processed[col].fillna(fill_value, inplace=True)
                print(f"컬럼 '{col}' 결측치를 {strategy} 값({fill_value:.2f})으로 대체")
    
    elif method == 'knn':
        numeric_cols = df_processed.select_dtypes(include=[np.number]).columns.tolist()
        if len(numeric_cols) > 0:
            imputer = KNNImputer(n_neighbors=n_neighbors)
            df_processed[numeric_cols] = imputer.fit_transform(df_processed[numeric_cols])
            print(f"KNN 방법으로 결측치 처리 완료 (n_neighbors={n_neighbors})")
        else:
            print("경고: 수치형 컬럼이 없어 KNN 방법을 사용할 수 없습니다.")
    
    return df_processed

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
p_method = {method}
p_strategy = {strategy}
# 컬럼 선택(columnSelections)에서 대상 컬럼을 도출. 선택이 없으면 None(전체 적용).
p_column_selections = {columnSelections}
p_columns = [c for c, s in p_column_selections.items() if isinstance(s, dict) and s.get('selected', False)] or None
p_n_neighbors = {n_neighbors}

# Execution
# cleaned_data = handle_missing_values(dataframe, p_method, p_strategy, p_columns, p_n_neighbors)
`,
  EncodeCategorical: `
import pandas as pd
from sklearn.preprocessing import LabelEncoder

def encode_categorical(df: pd.DataFrame, method: str = 'label', 
                      columns: list = None, drop: str = 'first',
                      handle_unknown: str = 'ignore', ordinal_mapping: dict = None):
    """
    범주형 변수를 인코딩합니다.
    """
    print(f"범주형 인코딩 방법: {method}")
    df_encoded = df.copy()
    
    if columns is None:
        columns = df_encoded.select_dtypes(include=['object', 'category']).columns.tolist()
    
    if method == 'label':
        for col in columns:
            if col in df_encoded.columns:
                le = LabelEncoder()
                df_encoded[col] = le.fit_transform(df_encoded[col].astype(str))
                print(f"컬럼 '{col}'에 Label Encoding 적용")
    
    elif method == 'one_hot':
        for col in columns:
            if col in df_encoded.columns:
                dummies = pd.get_dummies(df_encoded[col], prefix=col, drop_first=(drop == 'first'))
                df_encoded = pd.concat([df_encoded.drop(col, axis=1), dummies], axis=1)
                print(f"컬럼 '{col}'에 One-Hot Encoding 적용")
    
    elif method == 'ordinal':
        for col in columns:
            if col in df_encoded.columns:
                if ordinal_mapping and col in ordinal_mapping:
                    mapping = {val: idx for idx, val in enumerate(ordinal_mapping[col])}
                    df_encoded[col] = df_encoded[col].map(mapping)
                    if handle_unknown == 'ignore':
                        df_encoded[col].fillna(-1, inplace=True)
                else:
                    # 알파벳 순서로 매핑
                    unique_vals = sorted(df_encoded[col].unique())
                    mapping = {val: idx for idx, val in enumerate(unique_vals)}
                    df_encoded[col] = df_encoded[col].map(mapping)
                print(f"컬럼 '{col}'에 Ordinal Encoding 적용")
    
    return df_encoded

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
p_method = {method}
p_columns = {columns}
p_drop = {drop}
p_handle_unknown = {handle_unknown}
p_ordinal_mapping = {ordinal_mapping}

# Execution
# encoded_data = encode_categorical(dataframe, p_method, p_columns, p_drop, p_handle_unknown, p_ordinal_mapping)
`,
  ScalingTransform: `
from sklearn.preprocessing import MinMaxScaler, StandardScaler, RobustScaler
import pandas as pd
import numpy as np

def normalize_data(df: pd.DataFrame, method: str = 'MinMax', columns: list = None):
    """
    데이터를 정규화합니다.
    """
    print(f"데이터 정규화 방법: {method}")
    df_normalized = df.copy()

    if not columns:  # None 또는 빈 리스트면 전체 수치형 컬럼을 대상으로 함
        columns = df_normalized.select_dtypes(include=[np.number]).columns.tolist()
    
    if method == 'MinMax':
        scaler = MinMaxScaler()
    elif method == 'StandardScaler':
        scaler = StandardScaler()
    elif method == 'RobustScaler':
        scaler = RobustScaler()
    else:
        print(f"알 수 없는 정규화 방법: {method}. MinMax를 사용합니다.")
        scaler = MinMaxScaler()
    
    df_normalized[columns] = scaler.fit_transform(df_normalized[columns])
    print(f"정규화 완료. 컬럼: {columns}")
    
    return df_normalized

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
# columnSelections is a dict: {column_name: {selected: bool}}
p_method = {method}
column_selections = {columnSelections}
p_columns = [col for col, sel in column_selections.items() if sel.get('selected', False) and col in dataframe.columns]

# Execution
# normalized_data = normalize_data(dataframe, p_method, p_columns)
`,
  FeatureEngineer: `
import pandas as pd
import numpy as np

# Feature Engineer 모듈 — 기존 열에서 결정적 파생 특징을 만든다.
# operations: 리스트. 각 항목은 다음 중 하나(결정적):
#   {'type': 'cyclical',    'column': 'hr',          'period': 24}      -> {col}_sin, {col}_cos = sin/cos(2*pi*col/period)
#   {'type': 'interaction', 'columns': ['a', 'b']}                      -> a_x_b = a * b
#   {'type': 'trend',       'name': 'trend_index'}                      -> 0..n-1 시작점부터의 순번(추세)
p_operations = {operations}

def feature_engineer(df: pd.DataFrame, operations):
    df_fe = df.copy()
    if isinstance(operations, str):
        import json as _json
        operations = _json.loads(operations)
    for op in (operations or []):
        t = op.get('type')
        if t == 'cyclical':
            col = op.get('column')
            period = float(op.get('period', 24) or 24)
            if col in df_fe.columns and period:
                ang = 2.0 * np.pi * df_fe[col].astype(float) / period
                # 12자리 반올림: 수학적으로 같은 각(예: 1시·11시)의 값이 실행 환경마다 마지막 자리에서 달라지지 않게 한다
                df_fe[f'{col}_sin'] = np.round(np.sin(ang), 12)
                df_fe[f'{col}_cos'] = np.round(np.cos(ang), 12)
                print(f"  cyclical: {col} (period={period}) -> {col}_sin, {col}_cos")
        elif t == 'interaction':
            cols = op.get('columns', []) or []
            if len(cols) == 2 and all(c in df_fe.columns for c in cols):
                new_col = f"{cols[0]}_x_{cols[1]}"
                df_fe[new_col] = df_fe[cols[0]].astype(float) * df_fe[cols[1]].astype(float)
                print(f"  interaction: {cols[0]} * {cols[1]} -> {new_col}")
        elif t == 'trend':
            name = op.get('name', 'trend_index') or 'trend_index'
            df_fe[name] = np.arange(len(df_fe))
            print(f"  trend: {name} (0..{len(df_fe) - 1})")
    print(f"특징 공학 완료. 열 수: {df.shape[1]} -> {df_fe.shape[1]}")
    return df_fe

engineered_data = feature_engineer(dataframe, p_operations)
`,
  TransitionData: `
import pandas as pd
import numpy as np

def transform_data(df: pd.DataFrame, transformations: dict):
    """
    수치형 컬럼에 수학적 변환을 적용합니다.
    """
    print("데이터 변환 적용 중...")
    df_transformed = df.copy()
    
    for col, method in transformations.items():
        if method == 'None' or col not in df_transformed.columns:
            continue
        
        if not pd.api.types.is_numeric_dtype(df_transformed[col]):
            print(f"경고: 컬럼 '{col}'은 수치형이 아니므로 변환할 수 없습니다.")
            continue
        
        new_col_name = f"{col}_{method.lower().replace(' ', '_').replace('-', '_')}"
        print(f"  - 컬럼 '{col}'에 '{method}' 변환 적용 -> '{new_col_name}'")
        
        if method == 'Log':
            df_transformed[new_col_name] = np.log(df_transformed[col].apply(lambda x: x if x > 0 else np.nan))
            df_transformed[new_col_name].fillna(0, inplace=True)
        elif method == 'Square Root':
            df_transformed[new_col_name] = np.sqrt(df_transformed[col].apply(lambda x: x if x >= 0 else np.nan))
            df_transformed[new_col_name].fillna(0, inplace=True)
        elif method == 'Min-Log':
            min_val = df_transformed[col].min()
            df_transformed[new_col_name] = np.log((df_transformed[col] - min_val) + 1)
        elif method == 'Min-Square Root':
            min_val = df_transformed[col].min()
            df_transformed[new_col_name] = np.sqrt((df_transformed[col] - min_val) + 1)
    
    print("데이터 변환 완료.")
    return df_transformed

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI are captured in a dictionary
p_transformations = {transformations}

# Execution
# transformed_data = transform_data(dataframe, p_transformations)
`,
  ResampleData: `
import pandas as pd
from imblearn.over_sampling import SMOTE
from imblearn.under_sampling import NearMiss

def resample_data(df: pd.DataFrame, method: str = 'SMOTE', target_column: str = None):
    """
    클래스 불균형을 처리하기 위해 데이터를 리샘플링합니다.
    """
    if target_column is None:
        print("경고: 타겟 컬럼이 지정되지 않았습니다.")
        return df
    
    print(f"리샘플링 방법: {method}, 타겟 컬럼: {target_column}")
    
    X = df.drop(columns=[target_column])
    y = df[target_column]
    
    if method == 'SMOTE':
        smote = SMOTE(random_state=42)
        X_resampled, y_resampled = smote.fit_resample(X, y)
        print(f"SMOTE 적용 완료. {len(X)} -> {len(X_resampled)} 샘플")
    elif method == 'NearMiss':
        near_miss = NearMiss(version=1)
        X_resampled, y_resampled = near_miss.fit_resample(X, y)
        print(f"NearMiss 적용 완료. {len(X)} -> {len(X_resampled)} 샘플")
    else:
        print(f"알 수 없는 리샘플링 방법: {method}")
        return df
    
    df_resampled = pd.DataFrame(X_resampled, columns=X.columns)
    df_resampled[target_column] = y_resampled
    
    return df_resampled

# Assuming 'dataframe' is passed from the previous step
# Parameters from UI
p_method = {method}
p_target_column = {target_column}

# Execution
# resampled_data = resample_data(dataframe, p_method, p_target_column)
`,
  SplitData: `
from sklearn.model_selection import train_test_split
import pandas as pd

# sklearn의 train_test_split을 사용하여 데이터를 분할합니다.
# Assuming 'dataframe' is passed from the previous step

# DataFrame 인덱스를 명시적으로 0부터 시작하도록 리셋
# 이는 동일한 random_state로 항상 동일한 결과를 보장하기 위함입니다.
df = dataframe.copy()
df.index = range(len(df))

# Parameters from UI (값이 없으면 파라미터를 전달하지 않음)
{split_train_size}
{split_random_state}
{split_shuffle}
{split_stratify}
p_stratify_column = {stratify_column}

# Stratify 배열 준비
stratify_array = None
{split_stratify_check}

# 데이터 분할 (값이 없으면 파라미터를 전달하지 않음)
split_kwargs = {}
{split_train_size_kwarg}
{split_random_state_kwarg}
{split_shuffle_kwarg}
if stratify_array is not None:
    split_kwargs['stratify'] = stratify_array

train_data, test_data = train_test_split(df, **split_kwargs)
`,

  VIFChecker: `
from statsmodels.stats.outliers_influence import variance_inflation_factor
import pandas as pd
import numpy as np

# VIF (Variance Inflation Factor) 계산
# Assuming 'dataframe' is passed from the previous step

# Parameters from UI
p_feature_columns = {feature_columns}

# 미지정 시 전체 수치형 컬럼을 대상으로 함
if not p_feature_columns:
    p_feature_columns = dataframe.select_dtypes(include=[np.number]).columns.tolist()

# Feature columns 확인
if len(p_feature_columns) < 2:
    raise ValueError("At least 2 feature columns are required for VIF calculation")

# 선택된 feature columns가 DataFrame에 있는지 확인
missing_cols = [col for col in p_feature_columns if col not in dataframe.columns]
if missing_cols:
    raise ValueError(f"Columns not found in DataFrame: {missing_cols}")

# Feature columns만 선택
X = dataframe[p_feature_columns].copy()

# 결측치가 있는 행 제거
X = X.dropna()

if len(X) == 0:
    raise ValueError("No valid data after removing missing values")

# VIF 계산
vif_data = pd.DataFrame()
vif_data["Column"] = p_feature_columns
vif_data["VIF"] = [
    variance_inflation_factor(X.values, i)
    for i in range(len(p_feature_columns))
]

# 결과 출력
print("=" * 60)
print("VIF (Variance Inflation Factor) Results")
print("=" * 60)
print(vif_data.to_string(index=False))
print("\\nInterpretation:")
print("  VIF > 10: High multicollinearity (consider removing variable)")
print("  5 < VIF ≤ 10: Moderate multicollinearity (caution)")
print("  VIF ≤ 5: Low multicollinearity (acceptable)")
`,

  Join: `
import pandas as pd

# 두 데이터프레임을 조인합니다.
# dataframe: 첫 번째 데이터프레임
# dataframe2: 두 번째 데이터프레임

df1 = dataframe.copy()
df2 = dataframe2.copy()

# Parameters from UI
p_how = {how}
p_on = {on}
p_left_on = {left_on}
p_right_on = {right_on}
p_suffixes = {suffixes}

# 조인 키 설정
join_keys = {}
if p_on and p_on != 'None':
    join_keys['on'] = p_on
elif p_left_on and p_right_on and p_left_on != 'None' and p_right_on != 'None':
    join_keys['left_on'] = p_left_on
    join_keys['right_on'] = p_right_on
else:
    raise ValueError("Join key must be specified (on or left_on/right_on)")

# 조인 수행
result = pd.merge(
    df1,
    df2,
    how=p_how,
    suffixes=tuple(p_suffixes) if isinstance(p_suffixes, list) else ('_x', '_y'),
    **join_keys
)

# 결과 반환
joined_data = result
`,

  Concat: `
import pandas as pd

# 두 데이터프레임을 연결합니다.
# dataframe: 첫 번째 데이터프레임
# dataframe2: 두 번째 데이터프레임

df1 = dataframe.copy()
df2 = dataframe2.copy()

# Parameters from UI
p_axis = {axis}
p_ignore_index = {ignore_index}
p_sort = {sort}

# axis 값 변환 (vertical -> 0, horizontal -> 1)
axis_value = 0 if p_axis == 'vertical' else 1

# 연결 수행
result = pd.concat(
    [df1, df2],
    axis=axis_value,
    ignore_index=p_ignore_index,
    sort=p_sort
)

# 결과 반환
concatenated_data = result
`,

  LinearRegression: `
from sklearn.linear_model import LinearRegression, Lasso, Ridge, ElasticNet

# This module creates a linear regression model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_type = {model_type}
p_fit_intercept = {fit_intercept} == 'True'
p_alpha = {alpha}
p_l1_ratio = {l1_ratio}

# Create model instance based on model type
if p_model_type == 'LinearRegression':
    model = LinearRegression(fit_intercept=p_fit_intercept)
elif p_model_type == 'Lasso':
    model = Lasso(alpha=p_alpha, fit_intercept=p_fit_intercept, random_state=42)
elif p_model_type == 'Ridge':
    model = Ridge(alpha=p_alpha, fit_intercept=p_fit_intercept, random_state=42)
elif p_model_type == 'ElasticNet':
    model = ElasticNet(alpha=p_alpha, l1_ratio=p_l1_ratio, fit_intercept=p_fit_intercept, random_state=42)
else:
    print(f"Unknown model type: {p_model_type}. Defaulting to LinearRegression.")
    model = LinearRegression(fit_intercept=p_fit_intercept)

print(f"{p_model_type} model instance created successfully.")
print(f"  Fit Intercept: {p_fit_intercept}")
if p_model_type in ['Lasso', 'Ridge', 'ElasticNet']:
    print(f"  Alpha: {p_alpha}")
if p_model_type == 'ElasticNet':
    print(f"  L1 Ratio: {p_l1_ratio}")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  DecisionTree: `
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

# This module creates a decision tree model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_purpose = {model_purpose}
p_criterion = {criterion}
p_max_depth = {max_depth} if {max_depth} else None
p_min_samples_split = {min_samples_split}
p_min_samples_leaf = {min_samples_leaf}
p_class_weight = {class_weight} if {class_weight} else None

# Create model instance based on model purpose
if p_model_purpose == 'classification':
    criterion_clf = p_criterion.lower() if p_criterion else 'gini'
    model = DecisionTreeClassifier(
        criterion=criterion_clf,
        max_depth=p_max_depth,
        min_samples_split=p_min_samples_split,
        min_samples_leaf=p_min_samples_leaf,
        class_weight=p_class_weight,
        random_state=42
    )
else:
    criterion_reg = 'squared_error' if p_criterion == 'mse' else 'absolute_error'
    model = DecisionTreeRegressor(
        criterion=criterion_reg,
        max_depth=p_max_depth,
        min_samples_split=p_min_samples_split,
        min_samples_leaf=p_min_samples_leaf,
        random_state=42
    )
    
print(f"Decision Tree model instance created successfully ({p_model_purpose}).")
print(f"  Criterion: {p_criterion}")
print(f"  Max Depth: {p_max_depth}")
print(f"  Min Samples Split: {p_min_samples_split}")
print(f"  Min Samples Leaf: {p_min_samples_leaf}")
if p_model_purpose == 'classification':
    print(f"  Class Weight: {p_class_weight}")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  RandomForest: `
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor

# This module creates a random forest (bagged decision trees) model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_purpose = {model_purpose}
p_n_estimators = {n_estimators}
p_criterion = {criterion}
p_max_depth = {max_depth} if {max_depth} else None
p_max_features = {max_features} if {max_features} else None

# Create model instance based on model purpose
if p_model_purpose == 'classification':
    criterion_clf = p_criterion.lower() if p_criterion else 'gini'
    model = RandomForestClassifier(
        n_estimators=p_n_estimators,
        criterion=criterion_clf,
        max_depth=p_max_depth,
        max_features=p_max_features,
        random_state=42
    )
else:
    criterion_reg = 'squared_error' if p_criterion == 'mse' else 'absolute_error'
    model = RandomForestRegressor(
        n_estimators=p_n_estimators,
        criterion=criterion_reg,
        max_depth=p_max_depth,
        max_features=p_max_features,
        random_state=42
    )

print(f"Random Forest model instance created successfully ({p_model_purpose}).")
print(f"  N Estimators: {p_n_estimators}")
print(f"  Criterion: {p_criterion}")
print(f"  Max Depth: {p_max_depth}")
print(f"  Max Features: {p_max_features}")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  GradientBoosting: `
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor

# This module creates a gradient boosting tree model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_purpose = {model_purpose}
p_n_estimators = {n_estimators}
p_learning_rate = {learning_rate}
p_max_depth = {max_depth}

# Create model instance based on model purpose
if p_model_purpose == 'classification':
    model = GradientBoostingClassifier(
        n_estimators=p_n_estimators,
        learning_rate=p_learning_rate,
        max_depth=p_max_depth,
        random_state=42
    )
else:
    model = GradientBoostingRegressor(
        n_estimators=p_n_estimators,
        learning_rate=p_learning_rate,
        max_depth=p_max_depth,
        random_state=42
    )

print(f"Gradient Boosting model instance created successfully ({p_model_purpose}).")
print(f"  N Estimators: {p_n_estimators}")
print(f"  Learning Rate: {p_learning_rate}")
print(f"  Max Depth: {p_max_depth}")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  NeuralNetwork: `
from sklearn.neural_network import MLPClassifier, MLPRegressor

# This module creates a neural network model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_purpose = {model_purpose}
p_hidden_layer_sizes = {hidden_layer_sizes}
p_activation = {activation}
p_max_iter = {max_iter}
p_random_state = {random_state}

# Parse hidden_layer_sizes (e.g., "100" -> (100,), "100,50" -> (100, 50))
if isinstance(p_hidden_layer_sizes, str):
    hidden_layers = tuple(int(x.strip()) for x in p_hidden_layer_sizes.split(','))
else:
    hidden_layers = (100,) if p_hidden_layer_sizes is None else (p_hidden_layer_sizes,)

# Create model instance based on model purpose
if p_model_purpose == 'classification':
    model = MLPClassifier(
        hidden_layer_sizes=hidden_layers,
        activation=p_activation,
        max_iter=p_max_iter,
        random_state=p_random_state
    )
else:
    model = MLPRegressor(
        hidden_layer_sizes=hidden_layers,
        activation=p_activation,
        max_iter=p_max_iter,
        random_state=p_random_state
    )
    
print(f"Neural Network model instance created successfully ({p_model_purpose}).")
print(f"  Hidden Layer Sizes: {hidden_layers}")
print(f"  Activation: {p_activation}")
print(f"  Max Iter: {p_max_iter}")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  LogisticRegression: `
from sklearn.linear_model import LogisticRegression

# This module creates a logistic regression (classification) model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_penalty = {penalty}
p_C = {C}
p_solver = {solver}
p_max_iter = {max_iter}

model = LogisticRegression(penalty=p_penalty, C=p_C, solver=p_solver, max_iter=p_max_iter, random_state=42)

print(f"Logistic Regression model instance created (solver={p_solver}, C={p_C}, penalty={p_penalty}).")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  SVM: `
from sklearn.svm import SVC, SVR

# This module creates a support vector machine model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_purpose = {model_purpose}
p_C = {C}
p_kernel = {kernel}
p_gamma = {gamma}

# SVC supports random_state (used only when probability=True, harmless otherwise).
if p_model_purpose == 'classification':
    model = SVC(C=p_C, kernel=p_kernel, gamma=p_gamma, random_state=42)
else:
    model = SVR(C=p_C, kernel=p_kernel, gamma=p_gamma)

print(f"SVM model instance created ({p_model_purpose}, kernel={p_kernel}, C={p_C}).")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  LDA: `
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis

# This module creates a Linear Discriminant Analysis (classification) model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_solver = {solver}
p_shrinkage = {shrinkage} if {shrinkage} else None

# LDA is deterministic (no random_state needed). 'svd' solver requires shrinkage=None.
model = LinearDiscriminantAnalysis(solver=p_solver, shrinkage=p_shrinkage)

print(f"LDA model instance created (solver={p_solver}).")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  NaiveBayes: `
from sklearn.naive_bayes import GaussianNB, MultinomialNB, BernoulliNB

# This module creates a naive Bayes (classification) model instance.
# The model will be trained in the 'Train Model' module.
# Parameters from UI
p_model_type = {model_type}
p_alpha = {alpha}
p_fit_prior = {fit_prior} == 'True'

# Naive Bayes is deterministic (no random_state needed).
if p_model_type == 'MultinomialNB':
    model = MultinomialNB(alpha=p_alpha, fit_prior=p_fit_prior)
elif p_model_type == 'BernoulliNB':
    model = BernoulliNB(alpha=p_alpha, fit_prior=p_fit_prior)
else:
    model = GaussianNB()

print(f"Naive Bayes model instance created ({p_model_type}).")

# Note: The model is not fitted here. It will be fitted in the 'Train Model' module.
# model variable contains the model instance ready for training.
`,

  LogisticTradition: `
from sklearn.linear_model import LogisticRegression

def create_logistic_regression_model():
    """
    Creates a Logistic Regression model using scikit-learn.
    This model uses solvers like 'lbfgs' to find the optimal coefficients.
    It can handle regularization and is suitable for binary and multiclass classification.
    """
    print("Creating Logistic Regression model (sklearn.linear_model.LogisticRegression)...")

    # The parameters (e.g., penalty, C, solver) are hardcoded here for simplicity,
    # but could be exposed in the UI in a real application.
    model = LogisticRegression(random_state=42)
    
    print("Model created successfully.")
    return model

# This module defines the intent to use a scikit-learn LogisticRegression model.
# The actual training happens when this model is connected to a 'Train Model' module.
print("sklearn.linear_model.LogisticRegression model configured.")
`,

  TrainModel: `
import pandas as pd

# This module trains a model using the provided data.
# The model instance comes from a model definition module (e.g., LinearRegression module).
# Parameters from UI
p_feature_columns = {feature_columns}
p_label_column = {label_column}

# Assuming 'model' (from LinearRegression module) and 'dataframe' (from data source) are available
# Extract features and label from dataframe
X_train = dataframe[p_feature_columns]
y_train = dataframe[p_label_column]

# Train the model
trained_model = model.fit(X_train, y_train)

# The trained_model is now ready for use in Score Model or Evaluate Model modules
`,
  SweepParameters: `
import json
import pandas as pd
from sklearn.model_selection import GridSearchCV, RandomizedSearchCV

# This module tunes a model's hyperparameters with cross-validation and
# outputs the BEST FITTED estimator (drop-in replacement for Train Model).
# Inputs:
#   'model'     : an UNFITTED estimator from a model-definition module (e.g. Decision Tree)
#   'dataframe' : training data (typically the train split)
# Parameters from UI
p_feature_columns = {feature_columns}
p_label_column = {label_column}
p_search_strategy = {search_strategy}
p_param_grid = {param_grid}
p_cv = {cv}
p_scoring = {scoring}
p_n_iter = {n_iter}

# Extract features / label
X_train = dataframe[p_feature_columns]
y_train = dataframe[p_label_column]

# param_grid may arrive as a JSON string (from the UI) or already as a dict.
if isinstance(p_param_grid, str):
    param_grid = json.loads(p_param_grid)
else:
    param_grid = dict(p_param_grid)

# scoring: empty/None -> let sklearn use the estimator's default scorer
scoring = p_scoring if p_scoring else None

# cv as an INTEGER -> deterministic K-Fold (no shuffle) for reproducibility.
cv_folds = int(p_cv)

if p_search_strategy == 'RandomizedSearchCV':
    # RandomizedSearchCV is stochastic -> fix random_state=42 for reproducibility.
    search = RandomizedSearchCV(
        model,
        param_distributions=param_grid,
        n_iter=int(p_n_iter),
        cv=cv_folds,
        scoring=scoring,
        random_state=42,
        n_jobs=1,
    )
else:
    # GridSearchCV with integer cv is fully deterministic (default / fixture path).
    search = GridSearchCV(
        model,
        param_grid=param_grid,
        cv=cv_folds,
        scoring=scoring,
        n_jobs=1,
    )

search.fit(X_train, y_train)

# The best refitted estimator behaves exactly like a Train Model output.
trained_model = search.best_estimator_

print("Hyperparameter sweep complete.")
print(f"  Strategy: {p_search_strategy}")
print(f"  CV folds: {cv_folds}")
print(f"  Scoring: {scoring if scoring is not None else 'estimator default'}")
print(f"  Best params: {search.best_params_}")
print(f"  Best CV score: {search.best_score_:.6f}")

# Per-fold cross-validation report (mean / std across folds).
# Consistent metrics with a small std relative to the mean indicate the model
# should generalize well in production (Elston식 일반화 신뢰도 점검). Deterministic.
_best_idx = int(search.best_index_)
_cvr = search.cv_results_
print(f"  Best CV mean +/- std: {_cvr['mean_test_score'][_best_idx]:.6f} +/- {_cvr['std_test_score'][_best_idx]:.6f}")
for _f in range(cv_folds):
    _k = f'split{_f}_test_score'
    if _k in _cvr:
        print(f"    fold {_f}: {_cvr[_k][_best_idx]:.6f}")

# 'trained_model' is now ready for Score Model / Evaluate Model modules.
`,
  ScoreModel: `
import pandas as pd

# This module applies a trained model to a dataset to generate predictions.
# Input: 'trained_model' (from TrainModel), 'dataframe' (data to score)

# Extract feature columns from the trained model (sklearn stores feature names)
if hasattr(trained_model, 'feature_names_in_'):
    feature_columns = list(trained_model.feature_names_in_)
else:
    # Fallback: use all numeric columns in the dataset
    feature_columns = dataframe.select_dtypes(include=['number']).columns.tolist()

# Prepare features
X_second = dataframe[feature_columns]

# Apply model.predict()
predictions = trained_model.predict(X_second)

# Add predictions to the dataset
scored_data = dataframe.copy()
scored_data['Predict'] = predictions

# scored_data now contains original data plus predictions
`,
  KMeans: `
from sklearn.cluster import KMeans

# This module creates a K-Means clustering model instance.
# The model will be fitted in the 'Train Clustering Model' module.
# Parameters from UI
p_n_clusters = {n_clusters}
p_init = {init}
p_n_init = {n_init}
p_max_iter = {max_iter}
p_random_state = {random_state}
if p_random_state is None:
    p_random_state = 42  # 재현성 보장을 위한 기본 시드

model = KMeans(
    n_clusters=p_n_clusters,
    init=p_init,
    n_init=p_n_init,
    max_iter=p_max_iter,
    random_state=p_random_state,
)

print(f"K-Means model instance created (n_clusters={p_n_clusters}, init={p_init}).")
# Note: The model is not fitted here. It will be fitted in 'Train Clustering Model'.
# model variable contains the estimator instance ready for training.
`,
  PCA: `
from sklearn.decomposition import PCA

# This module creates a PCA (dimensionality reduction) model instance.
# The model will be fitted in the 'Train Clustering Model' module.
# Parameters from UI
p_n_components = {n_components}

model = PCA(n_components=p_n_components, random_state=42)

print(f"PCA model instance created (n_components={p_n_components}).")
# Note: The model is not fitted here. It will be fitted in 'Train Clustering Model'.
# model variable contains the estimator instance ready for training.
`,
  DBSCAN: `
from sklearn.cluster import DBSCAN

# This module creates a DBSCAN (density-based) clustering model instance.
# The model will be fitted in the 'Train Clustering Model' module.
# Parameters from UI
p_eps = {eps}
p_min_samples = {min_samples}

model = DBSCAN(eps=p_eps, min_samples=p_min_samples)

print(f"DBSCAN model instance created (eps={p_eps}, min_samples={p_min_samples}).")
# Note: DBSCAN is transductive — it has no separate .predict; cluster labels
# (incl. -1 for noise) are computed during .fit and exposed via .labels_.
# model variable contains the estimator instance ready for training.
`,
  HierarchicalClustering: `
from sklearn.cluster import AgglomerativeClustering

# This module creates an Agglomerative (hierarchical) clustering model instance.
# The model will be fitted in the 'Train Clustering Model' module.
# Parameters from UI
p_n_clusters = {n_clusters}
p_linkage = {linkage}
p_metric = {metric}
# 'ward' linkage only supports the euclidean metric.
if p_linkage == 'ward':
    p_metric = 'euclidean'

model = AgglomerativeClustering(n_clusters=p_n_clusters, linkage=p_linkage, metric=p_metric)

print(f"Agglomerative clustering model instance created (n_clusters={p_n_clusters}, linkage={p_linkage}).")
# Note: hierarchical clustering is transductive — labels are computed during .fit
# and exposed via .labels_ (no separate .predict).
# model variable contains the estimator instance ready for training.
`,
  TrainClusteringModel: `
import pandas as pd

# This module fits an unsupervised model (K-Means / PCA) with the provided data.
# The model instance comes from a 'K-Means' or 'PCA' module ('model').
# Parameters from UI
p_feature_columns = {feature_columns}

# Empty selection → use all numeric columns
if not p_feature_columns:
    feature_cols = dataframe.select_dtypes(include=['number']).columns.tolist()
else:
    feature_cols = [c for c in p_feature_columns if c in dataframe.columns]
    if not feature_cols:
        # Saved feature_columns don't match any column in the current data
        # (e.g. a stale pipeline) → fall back to numeric columns instead of failing.
        feature_cols = dataframe.select_dtypes(include=['number']).columns.tolist()

X = dataframe[feature_cols]

# Fit the unsupervised model (KMeans/PCA both fit on features only — no label).
trained_model = model.fit(X)

print(f"Clustering model trained on {len(feature_cols)} feature(s): {feature_cols}")
# trained_model is now ready for use in the 'Clustering Data' module.
`,
  ClusteringData: `
import pandas as pd
import numpy as np

# This module applies a fitted model to produce cluster assignments / components.
# Input: 'trained_model' (from Train Clustering Model), 'dataframe' (data to transform)

# Prefer the feature names the model was fitted on (sklearn stores them).
if hasattr(trained_model, 'feature_names_in_'):
    feature_cols = list(trained_model.feature_names_in_)
else:
    feature_cols = dataframe.select_dtypes(include=['number']).columns.tolist()

X = dataframe[feature_cols]
clustered_data = dataframe.copy()

# Clustering models (KMeans) expose .predict → assign cluster labels.
# Dimensionality reduction (PCA) exposes .transform → append principal components.
# Transductive clusterers (DBSCAN) have neither → reuse .labels_ from .fit.
if hasattr(trained_model, 'predict'):
    clustered_data['Cluster'] = trained_model.predict(X)
elif hasattr(trained_model, 'transform'):
    components = np.asarray(trained_model.transform(X))
    for i in range(components.shape[1]):
        clustered_data[f'PC{i + 1}'] = components[:, i]
else:
    # DBSCAN/Agglomerative: labels_ aligns row-wise with the fitted data
    # (the pipeline feeds the same dataset to fit and to this module). -1 = noise.
    clustered_data['Cluster'] = np.asarray(trained_model.labels_)

# clustered_data now contains original data plus cluster assignments / components.
`,
  Recommender: `
import pandas as pd
import numpy as np
from sklearn.decomposition import NMF

# This module is a SELF-CONTAINED collaborative-filtering recommender.
# Input 'dataframe' is a LONG-format ratings table (one row = one user rated one item).
# It builds a user x item matrix, factorizes it with NMF (deterministic, random_state=42),
# reconstructs predicted ratings, and outputs the Top-N unseen items per user.
# (NMF / TruncatedSVD are available in Pyodide's scikit-learn — 'surprise' is NOT.)
# Healthcare / insurance cross-sell example: user_id=member, item_id=service/product, rating=engagement.
# Parameters from UI
p_user_col = {user_col}
p_item_col = {item_col}
p_rating_col = {rating_col}
p_n_components = {n_components}
p_top_n = {top_n}

# 1) Collapse duplicate (user, item) pairs to their mean rating, then pivot to a matrix.
agg = dataframe.groupby([p_user_col, p_item_col], as_index=False)[p_rating_col].mean()
matrix = agg.pivot(index=p_user_col, columns=p_item_col, values=p_rating_col)
# Deterministic ordering of users/items (independent of input row order).
matrix = matrix.sort_index(axis=0).sort_index(axis=1)

users = list(matrix.index)
items = list(matrix.columns)
R = matrix.to_numpy(dtype=float)
rated_mask = ~np.isnan(R)            # True where the user already rated the item
R_filled = np.nan_to_num(R, nan=0.0)  # NMF needs a non-negative, NaN-free matrix

# 2) Factorize with NMF. 'nndsvda' init + fixed random_state=42 => fully deterministic.
n_comp = max(1, min(int(p_n_components), min(R_filled.shape)))
model = NMF(n_components=n_comp, init='nndsvda', random_state=42, max_iter=500)
W = model.fit_transform(R_filled)
H = model.components_
R_hat = W @ H                          # reconstructed (predicted) ratings

# 3) For each user, recommend the Top-N highest-scoring items they have NOT rated.
recs = []
for ui, u in enumerate(users):
    scores = R_hat[ui].copy()
    scores[rated_mask[ui]] = -np.inf   # exclude already-rated items
    # Stable tie-break by item position keeps results reproducible across versions.
    order = sorted(range(len(items)), key=lambda j: (-scores[j], j))
    rank = 0
    for j in order:
        if not np.isfinite(scores[j]):
            continue
        rank += 1
        recs.append({
            p_user_col: u,
            'rank': rank,
            p_item_col: items[j],
            'predicted_rating': round(float(R_hat[ui, j]), 4),
        })
        if rank >= int(p_top_n):
            break

recommendations = pd.DataFrame(recs, columns=[p_user_col, 'rank', p_item_col, 'predicted_rating'])
recommendations = recommendations.sort_values([p_user_col, 'rank']).reset_index(drop=True)

print(f"Recommender: {len(users)} users x {len(items)} items, {n_comp} components -> {len(recommendations)} recommendations.")
# recommendations is a long-format DataFrame: one row per (user, recommended item).
`,
  EvaluateModel: `
from sklearn.metrics import (
    accuracy_score, precision_score, recall_score, f1_score,
    mean_squared_error, mean_absolute_error, r2_score,
    roc_auc_score, average_precision_score,
    confusion_matrix, roc_curve,
)
import pandas as pd
import numpy as np

# This module evaluates model performance using the scored data from ScoreModel.
# The scored data should contain both actual values (label_column) and predictions (prediction_column).
# Parameters from UI
p_label_column = {label_column}
p_prediction_column = {prediction_column}
p_model_type = {model_type}

# Assuming 'scored_data' (from ScoreModel module) is available
# Extract actual values and predictions
y_true = scored_data[p_label_column]
y_pred = scored_data[p_prediction_column]

# Calculate evaluation metrics based on model type
if p_model_type == 'classification':
    # Classification metrics
    accuracy = accuracy_score(y_true, y_pred)
    precision = precision_score(y_true, y_pred, average='weighted', zero_division=0)
    recall = recall_score(y_true, y_pred, average='weighted', zero_division=0)
    f1 = f1_score(y_true, y_pred, average='weighted', zero_division=0)

    evaluation_metrics = {
        'accuracy': accuracy,
        'precision': precision,
        'recall': recall,
        'f1_score': f1
    }

    print("Classification Evaluation Metrics:")
    print(f"  Accuracy: {accuracy:.6f}")
    print(f"  Precision: {precision:.6f}")
    print(f"  Recall: {recall:.6f}")
    print(f"  F1-Score: {f1:.6f}")

    # --- ROC-AUC & Average Precision (deterministic given a fixed fitted model) ---
    # roc_auc_score / average_precision_score need score-like inputs (probabilities or
    # decision scores), not hard class labels. We re-derive them from the still-in-scope
    # 'trained_model' (set by ScoreModel). Everything is wrapped so that models without
    # probability support, or any edge case, degrade gracefully to 'N/A' — never crash.
    roc_auc = None
    avg_precision = None
    try:
        classes_sorted = sorted(pd.unique(y_true).tolist())
        feat_cols = list(getattr(trained_model, 'feature_names_in_', []))
        if not feat_cols:
            feat_cols = scored_data.select_dtypes(include=['number']).columns.tolist()
        X_eval = scored_data[feat_cols]
        if hasattr(trained_model, 'predict_proba'):
            y_score = np.asarray(trained_model.predict_proba(X_eval))
        elif hasattr(trained_model, 'decision_function'):
            y_score = np.asarray(trained_model.decision_function(X_eval))
        else:
            y_score = None

        if y_score is not None:
            if len(classes_sorted) == 2:
                # Binary: use the positive-class score column.
                if y_score.ndim == 2 and y_score.shape[1] >= 2:
                    pos_score = y_score[:, 1]
                else:
                    pos_score = y_score.ravel()
                pos_label = classes_sorted[1]
                y_bin = (np.asarray(y_true) == pos_label).astype(int)
                roc_auc = float(roc_auc_score(y_bin, pos_score))
                avg_precision = float(average_precision_score(y_bin, pos_score))
            else:
                # Multiclass: safe one-vs-rest macro AUC (deterministic).
                roc_auc = float(roc_auc_score(
                    y_true, y_score, multi_class='ovr', average='macro'
                ))
    except Exception:
        roc_auc = None
        avg_precision = None

    if roc_auc is not None:
        evaluation_metrics['roc_auc'] = roc_auc
        print(f"  ROC-AUC: {roc_auc:.6f}")
    else:
        print("  ROC-AUC: N/A (model has no probability/score output)")
    if avg_precision is not None:
        evaluation_metrics['average_precision'] = avg_precision
        print(f"  Average Precision (PR-AUC): {avg_precision:.6f}")
    else:
        print("  Average Precision (PR-AUC): N/A (binary probability scores required)")

    # --- Threshold sweep + ROC curve (binary only, deterministic) ---
    # 양성 클래스 점수(pos_score)와 이진 정답(y_bin)을 결정적 우선순위로 확보한다.
    #   ① scored_data에 '*_Predict_Proba_1'로 끝나는 단일 컬럼이 있으면 그것을 사용
    #   ② 없으면 trained_model.predict_proba/decision_function에서 재도출
    # 둘 다 없으면(하드 라벨·확률 미지원) 스윕/ROC는 N/A로 우아하게 생략(크래시 금지).
    sweep_pos_score = None
    sweep_y_bin = None
    try:
        classes_for_sweep = sorted(pd.unique(y_true).tolist())
        if len(classes_for_sweep) == 2:
            pos_label_sweep = classes_for_sweep[1]
            sweep_y_bin = (np.asarray(y_true) == pos_label_sweep).astype(int)
            # ① proba 컬럼 우선('*_Predict_Proba_1'로 끝나는 컬럼; 정렬 후 단일/첫 컬럼)
            proba_cols = sorted([c for c in scored_data.columns if str(c).endswith('_Predict_Proba_1')])
            if len(proba_cols) >= 1:
                sweep_pos_score = np.asarray(scored_data[proba_cols[0]], dtype=float)
            else:
                # ② 모델에서 재도출(위 ROC-AUC 블록과 동일 규칙)
                feat_cols_s = list(getattr(trained_model, 'feature_names_in_', []))
                if not feat_cols_s:
                    feat_cols_s = scored_data.select_dtypes(include=['number']).columns.tolist()
                X_sweep = scored_data[feat_cols_s]
                if hasattr(trained_model, 'predict_proba'):
                    sc = np.asarray(trained_model.predict_proba(X_sweep))
                    sweep_pos_score = sc[:, 1] if (sc.ndim == 2 and sc.shape[1] >= 2) else sc.ravel()
                elif hasattr(trained_model, 'decision_function'):
                    sweep_pos_score = np.asarray(trained_model.decision_function(X_sweep)).ravel()
    except Exception:
        sweep_pos_score = None
        sweep_y_bin = None

    if sweep_pos_score is not None and sweep_y_bin is not None:
        # Threshold sweep: 0.00~1.00을 0.05 간격으로(결정적), 각 임계값의 acc/prec/rec/f1 + 혼동행렬.
        # proba가 아닌 decision_function 점수면 0~1 범위를 벗어날 수 있으나, 표는 점수 자체에 임계값을
        # 적용하므로 동일하게 결정적이다(점수 분포는 모델·데이터 고정 시 불변).
        print("  Threshold sweep (binary; pos-class score >= threshold):")
        print("    threshold  accuracy  precision    recall  f1_score      tp      fp      tn      fn")
        sweep_rows = []
        for th in np.arange(0.0, 1.0001, 0.05):
            th = float(round(th, 2))
            y_pred_th = (sweep_pos_score >= th).astype(int)
            acc_th = float(accuracy_score(sweep_y_bin, y_pred_th))
            prec_th = float(precision_score(sweep_y_bin, y_pred_th, average='binary', zero_division=0))
            rec_th = float(recall_score(sweep_y_bin, y_pred_th, average='binary', zero_division=0))
            f1_th = float(f1_score(sweep_y_bin, y_pred_th, average='binary', zero_division=0))
            cm_th = confusion_matrix(sweep_y_bin, y_pred_th, labels=[0, 1])
            tn_th = int(cm_th[0, 0]); fp_th = int(cm_th[0, 1])
            fn_th = int(cm_th[1, 0]); tp_th = int(cm_th[1, 1])
            sweep_rows.append({
                'threshold': th, 'accuracy': acc_th, 'precision': prec_th,
                'recall': rec_th, 'f1_score': f1_th,
                'tp': tp_th, 'fp': fp_th, 'tn': tn_th, 'fn': fn_th,
            })
            print(f"    {th:9.2f}  {acc_th:8.6f}  {prec_th:9.6f}  {rec_th:8.6f}  {f1_th:8.6f}  {tp_th:6d}  {fp_th:6d}  {tn_th:6d}  {fn_th:6d}")
        evaluation_metrics['threshold_sweep'] = sweep_rows

        # ROC 곡선: roc_curve로 (fpr, tpr, 임계값) 산출(결정적). 점이 많으면 균등 다운샘플(최대 21점).
        fpr, tpr, roc_thr = roc_curve(sweep_y_bin, sweep_pos_score)
        n_pts = len(fpr)
        if n_pts > 21:
            idx = np.unique(np.linspace(0, n_pts - 1, 21).astype(int))
        else:
            idx = np.arange(n_pts)
        roc_points = [(float(fpr[i]), float(tpr[i])) for i in idx]
        evaluation_metrics['roc_curve'] = roc_points
        roc_auc_label = f"{roc_auc:.6f}" if roc_auc is not None else "N/A"
        print(f"  ROC curve (fpr, tpr) — {len(roc_points)} points, AUC={roc_auc_label}:")
        for fx, tx in roc_points:
            print(f"    fpr={fx:.6f}  tpr={tx:.6f}")
    else:
        print("  Threshold sweep / ROC: N/A (probability scores unavailable)")

else:  # regression
    # Regression metrics
    mse = mean_squared_error(y_true, y_pred)
    rmse = np.sqrt(mse)
    mae = mean_absolute_error(y_true, y_pred)
    r2 = r2_score(y_true, y_pred)

    # Relative errors (book Ch5 standard: compare model error to a naive mean predictor).
    # Deterministic; guarded against a zero-variance target (constant y_true).
    y_true_arr = np.asarray(y_true, dtype=float)
    y_pred_arr = np.asarray(y_pred, dtype=float)
    y_mean = float(np.mean(y_true_arr))
    ss_res = float(np.sum((y_true_arr - y_pred_arr) ** 2))
    ss_tot = float(np.sum((y_true_arr - y_mean) ** 2))
    abs_res = float(np.sum(np.abs(y_true_arr - y_pred_arr)))
    abs_tot = float(np.sum(np.abs(y_true_arr - y_mean)))
    rse = (ss_res / ss_tot) if ss_tot > 0 else float('nan')   # Relative Squared Error
    rae = (abs_res / abs_tot) if abs_tot > 0 else float('nan') # Relative Absolute Error

    evaluation_metrics = {
        'mse': mse,
        'rmse': rmse,
        'mae': mae,
        'r2': r2,
        'relative_squared_error': rse,
        'relative_absolute_error': rae
    }

    print("Regression Evaluation Metrics:")
    print(f"  Mean Squared Error (MSE): {mse:.6f}")
    print(f"  Root Mean Squared Error (RMSE): {rmse:.6f}")
    print(f"  Mean Absolute Error (MAE): {mae:.6f}")
    print(f"  R-squared (R²): {r2:.6f}")
    print(f"  Relative Squared Error (RSE): {rse:.6f}")
    print(f"  Relative Absolute Error (RAE): {rae:.6f}")

    # Residual diagnostics summary (Elston식 "잔차 심문"): 잔차 = 예측 - 실제.
    # 시각 차트는 앱 미리보기에서 제공하고, 여기서는 결정적 요약 통계를 출력/저장한다.
    residuals = y_pred_arr - y_true_arr
    res_mean = float(np.mean(residuals))
    res_std = float(np.std(residuals))
    res_q = np.quantile(residuals, [0.0, 0.25, 0.5, 0.75, 1.0])
    res_outliers = int(np.sum(np.abs(residuals - res_mean) > 3.0 * res_std)) if res_std > 0 else 0
    evaluation_metrics['residual_mean'] = res_mean
    evaluation_metrics['residual_std'] = res_std
    evaluation_metrics['residual_min'] = float(res_q[0])
    evaluation_metrics['residual_q25'] = float(res_q[1])
    evaluation_metrics['residual_median'] = float(res_q[2])
    evaluation_metrics['residual_q75'] = float(res_q[3])
    evaluation_metrics['residual_max'] = float(res_q[4])
    evaluation_metrics['residual_outliers_3sd'] = res_outliers
    print("  Residual summary (pred - actual):")
    print(f"    mean: {res_mean:.6f}  std: {res_std:.6f}")
    print(f"    min/q25/median/q75/max: {res_q[0]:.6f} / {res_q[1]:.6f} / {res_q[2]:.6f} / {res_q[3]:.6f} / {res_q[4]:.6f}")
    print(f"    |resid|>3sd outliers: {res_outliers}")

# evaluation_metrics contains all calculated statistics
`,
  FeatureImportance: `
import pandas as pd
import numpy as np
from sklearn.inspection import permutation_importance

# Feature Importance 모듈 — 순열 특징중요도(결정적, random_state=42).
# 입력: trained_model(학습된 모델) + dataframe(특징+레이블 포함, 보통 test 분할).
# 한 특징을 무작위로 섞었을 때 성능이 얼마나 나빠지는가로 그 특징의 기여를 잰다(모델 비의존).
p_label_column = {label_column}
p_n_repeats = {n_repeats}

# 특징 컬럼은 학습된 모델에서 가져온다(sklearn이 feature_names_in_ 보존).
if hasattr(trained_model, 'feature_names_in_'):
    fi_features = list(trained_model.feature_names_in_)
else:
    fi_features = [c for c in dataframe.columns if c != p_label_column]

X_imp = dataframe[fi_features]
y_imp = dataframe[p_label_column]

_pi = permutation_importance(
    trained_model, X_imp, y_imp,
    n_repeats=int(p_n_repeats), random_state=42, n_jobs=1
)

feature_importances = pd.DataFrame({
    'feature': fi_features,
    'importance_mean': _pi.importances_mean,
    'importance_std': _pi.importances_std,
}).sort_values('importance_mean', ascending=False).reset_index(drop=True)

print("순열 특징중요도 (높은 순):")
for _, _row in feature_importances.iterrows():
    print(f"  {_row['feature']}: {_row['importance_mean']:.6f} +/- {_row['importance_std']:.6f}")
# 중요도가 낮은 특징부터 가지치기(SelectData/TrainModel feature_columns 조정) 후보로 삼는다.
`,
  OLSModel: `
import statsmodels.api as sm

# This module defines an OLS (Ordinary Least Squares) regression model.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI: None (OLS has no configurable parameters)

print("OLS Model definition created successfully.")
print("This model will be instantiated and fitted using statsmodels.OLS in the Result Model module.")
`,
  LogisticModel: `
import statsmodels.api as sm

# This module defines a Logistic regression model.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI: None (Logistic has no configurable parameters)

print("Logistic Model definition created successfully.")
print("This model will be instantiated and fitted using statsmodels.Logit in the Result Model module.")
`,
  PoissonModel: `
import statsmodels.api as sm

# This module defines a Poisson regression model.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI
p_max_iter = {max_iter}

print(f"Poisson Model definition created successfully (max_iter={p_max_iter}).")
print("This model will be instantiated and fitted using statsmodels.Poisson in the Result Model module.")
`,
  QuasiPoissonModel: `
import statsmodels.api as sm

# This module defines a Quasi-Poisson regression model.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI
p_max_iter = {max_iter}

print(f"Quasi-Poisson Model definition created successfully (max_iter={p_max_iter}).")
print("This model will be instantiated and fitted using statsmodels.GLM with Poisson family in the Result Model module.")
`,
  NegativeBinomialModel: `
import statsmodels.api as sm

# This module defines a Negative Binomial regression model.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI
p_max_iter = {max_iter}
p_disp = {disp}

print(f"Negative Binomial Model definition created successfully (max_iter={p_max_iter}, disp={p_disp}).")
print("This model will be instantiated and fitted using statsmodels.NegativeBinomial in the Result Model module.")
`,
  StatModels: `
import statsmodels.api as sm

# This module configures advanced statistical models (Gamma, Tweedie) from the statsmodels library.
# The model instance will be created in the 'Result Model' module using this definition.
# Parameters from UI
selected_model_type = {model}

print(f"Stat Models definition created successfully (model type: {selected_model_type}).")
print("This model will be instantiated and fitted in the Result Model module.")
`,

  ResultModel: `
import pandas as pd
import numpy as np
import statsmodels.api as sm

def run_stats_model(df: pd.DataFrame, model_type: str, feature_columns: list, label_column: str, max_iter: int = 100, disp: float = 1.0):
    """
    statsmodels를 사용하여 통계 모델을 피팅합니다.
    """
    print(f"{model_type} 모델 피팅 중...")
    
    X = df[feature_columns]
    y = df[label_column]
    X = sm.add_constant(X, prepend=True)
    
    if model_type == 'OLS':
        model = sm.OLS(y, X)
    elif model_type == 'Logit' or model_type == 'Logistic':
        model = sm.Logit(y, X)
    elif model_type == 'Poisson':
        model = sm.Poisson(y, X)
        results = model.fit(maxiter=max_iter)
        print(f"\\n--- {model_type} 모델 결과 ---")
        print(results.summary())
        return results
    elif model_type == 'QuasiPoisson':
        model = sm.GLM(y, X, family=sm.families.Poisson())
        results = model.fit(maxiter=max_iter)
        # Quasi-Poisson은 분산을 과분산 파라미터로 조정
        mu = results.mu
        pearson_resid = (y - mu) / np.sqrt(mu)
        phi = np.sum(pearson_resid**2) / (len(y) - len(feature_columns) - 1)
        results.scale = phi
        print(f"\\n--- {model_type} 모델 결과 ---")
        print(results.summary())
        return results
    elif model_type == 'NegativeBinomial':
        model = sm.NegativeBinomial(y, X, loglike_method='nb2')
        results = model.fit(maxiter=max_iter, disp=disp)
        # bfgs가 수렴하지 못하면(특징 척도 차이가 큰 경우 등) newton으로 다시 적합
        if not results.mle_retvals.get('converged', True) or not np.isfinite(results.llf):
            try:
                alt = model.fit(method='newton', maxiter=max_iter, disp=disp)
                if alt.mle_retvals.get('converged', False) and np.isfinite(alt.llf):
                    results = alt
            except Exception:
                pass
        print(f"\\n--- {model_type} 모델 결과 ---")
        print(results.summary())
        return results
    elif model_type == 'Gamma':
        model = sm.GLM(y, X, family=sm.families.Gamma())
    elif model_type == 'Tweedie':
        model = sm.GLM(y, X, family=sm.families.Tweedie(var_power=1.5))
    else:
        print(f"오류: 알 수 없는 모델 타입 '{model_type}'")
        return None
    
    try:
        results = model.fit()
        print(f"\\n--- {model_type} 모델 결과 ---")
        print(results.summary())
        return results
    except Exception as e:
        print(f"모델 피팅 중 오류 발생: {e}")
        return None

# Assuming 'dataframe' is passed from a data module.
# The 'model_type' would be passed from the connected model definition module.
# Parameters from UI
p_feature_columns = {feature_columns}
p_label_column = {label_column}
# p_model_type = 'OLS'  # This would be set dynamically based on model definition output

# Execution
# model_results = run_stats_model(
#     dataframe,
#     p_model_type,
#     p_feature_columns,
#     p_label_column
# )
`,
  PredictModel: `
import pandas as pd
import statsmodels.api as sm

def predict_with_statsmodel(results, df: pd.DataFrame):
    """
    Applies a fitted statsmodels result object to a new dataset to generate predictions.
    """
    print("Generating predictions with the fitted statsmodels model...")
    
    # Ensure the 'const' column is present for the intercept
    df_with_const = sm.add_constant(df, prepend=True, has_constant='raise')
    
    # Ensure columns in the prediction data match the model's exog names
    # and are in the same order.
    required_cols = results.model.exog_names
    df_aligned = df_with_const.reindex(columns=required_cols).fillna(0)

    predictions = results.predict(df_aligned)
    
    predict_df = df.copy()
    predict_df['Predict'] = predictions
    
    print("Prediction complete. 'Predict' column added.")
    print(predict_df.head())
    
    return predict_df

# Assuming 'model_results' (from ResultModel) and a dataframe 'data_to_predict' are available
#
# Execution
# predicted_data = predict_with_statsmodel(model_results, data_to_predict)
`,
  FitLossDistribution: `
from scipy import stats
import pandas as pd

def fit_loss_distribution(df: pd.DataFrame, loss_column: str, dist_type: str = 'Pareto'):
    """
    손실 데이터에 통계 분포를 피팅합니다.
    """
    print(f"{dist_type} 분포 피팅 중 (컬럼: {loss_column})...")
    loss_data = df[loss_column].dropna()
    
    if dist_type.lower() == 'pareto':
        params = stats.pareto.fit(loss_data, floc=0)
        print(f"Pareto 파라미터 (shape, loc, scale): {params}")
    elif dist_type.lower() == 'lognormal':
        params = stats.lognorm.fit(loss_data, floc=0)
        print(f"Lognormal 파라미터 (shape, loc, scale): {params}")
    else:
        print(f"오류: 지원하지 않는 분포 타입 '{dist_type}'")
        return None
    
    return params

# Assuming 'dataframe' is passed from a previous step
# Parameters from UI
p_loss_column = {loss_column}
p_dist_type = {distribution_type}

# Execution
# fitted_params = fit_loss_distribution(dataframe, p_loss_column, p_dist_type)
`,

  GenerateExposureCurve: `
import numpy as np
from scipy import stats

def generate_exposure_curve(dist_type: str, params: tuple, total_loss: float):
    """
    피팅된 분포로부터 노출 곡선을 생성합니다.
    """
    print("노출 곡선 생성 중...")
    
    if dist_type.lower() == 'pareto':
        dist = stats.pareto(b=params[0], loc=params[1], scale=params[2])
    elif dist_type.lower() == 'lognormal':
        dist = stats.lognorm(s=params[0], loc=params[1], scale=params[2])
    else:
        raise ValueError(f"지원하지 않는 분포: {dist_type}")
    
    max_retention = total_loss * 2  # Go beyond total loss for a full curve
    retention_points = np.linspace(0, max_retention, 100)
    loss_percentages = 1 - dist.cdf(retention_points)
    
    curve_data = list(zip(retention_points, loss_percentages))
    
    print("노출 곡선 생성 완료.")
    return curve_data

# Assuming 'fitted_params' and 'total_loss' are available
# p_dist_type = 'Pareto'  # From FitLossDistribution module
# p_total_loss = 50000000  # From input data
#
# Execution
# exposure_curve = generate_exposure_curve(p_dist_type, fitted_params, p_total_loss)
`,

  PriceXoLLayer: `
import numpy as np

def price_xol_layer(curve_data: list, total_loss: float, retention: float, 
                   limit: float, loading_factor: float = 1.5):
    """
    노출 곡선을 사용하여 XoL 레이어의 가격을 책정합니다.
    """
    print(f"레이어 가격 책정: {limit:,.0f} xs {retention:,.0f}")
    
    retentions, loss_pcts = zip(*curve_data)
    
    pct_at_retention = np.interp(retention, retentions, loss_pcts)
    pct_at_limit_plus_retention = np.interp(retention + limit, retentions, loss_pcts)
    
    layer_loss_pct = pct_at_retention - pct_at_limit_plus_retention
    expected_layer_loss = total_loss * layer_loss_pct
    rate_on_line = (expected_layer_loss / limit) * 100 if limit > 0 else 0
    final_premium = expected_layer_loss * loading_factor
    
    print(f"  - 예상 레이어 손실: {expected_layer_loss:,.2f}")
    print(f"  - Rate on Line (RoL): {rate_on_line:.2f}%")
    print(f"  - 최종 보험료 (로딩 팩터 {loading_factor}): {final_premium:,.2f}")
    
    return final_premium, expected_layer_loss, rate_on_line

# Assuming 'exposure_curve' and 'total_loss' are available
# Parameters from UI
p_retention = {retention}
p_limit = {limit}
p_loading_factor = {loading_factor}
# p_total_loss = 50000000  # from GenerateExposureCurve step

# Execution
# premium, _, _ = price_xol_layer(exposure_curve, p_total_loss, p_retention, p_limit, p_loading_factor)
`,
  XolLoading: `
import pandas as pd

# This is identical to the standard LoadData module but conceptually used for XoL data.
def load_xol_data(file_path: str):
    """
    Loads claims data from a CSV file, expecting columns like 'year', 'loss'.
    """
    print(f"Loading XoL claims data from: {file_path}")
    df = pd.read_csv(file_path)
    print("XoL data loaded successfully.")
    return df

# Parameters from UI
p_file_path = {source}

# Execution
# xol_dataframe = load_xol_data(p_file_path)
`,

  ApplyThreshold: `
import pandas as pd

def apply_loss_threshold(df: pd.DataFrame, threshold: float, loss_col: str):
    """
    Filters out claims that are below the specified threshold.
    """
    print(f"Applying threshold of {threshold:,.0f} to column '{loss_col}'...")
    original_rows = len(df)
    filtered_df = df[df[loss_col] >= threshold].copy()
    retained_rows = len(filtered_df)
    print(f"Retained {retained_rows} of {original_rows} claims.")
    return filtered_df

# Assuming 'xol_dataframe' is passed from the previous step
# Parameters from UI
p_threshold = {threshold}
p_loss_column = {loss_column}

# Execution
# large_claims_df = apply_loss_threshold(xol_dataframe, p_threshold, p_loss_column)
`,

  DefineXolContract: `
# This module defines the parameters for an Excess of Loss (XoL) reinsurance contract.
# These parameters are then used by downstream modules.

# Parameters from UI
p_deductible = {deductible}  # Also known as retention
p_limit = {limit}
p_reinstatements = {reinstatements}
p_agg_deductible = {aggDeductible}
p_expense_ratio = {expenseRatio}

contract_terms = {
    'deductible': p_deductible,
    'limit': p_limit,
    'reinstatements': p_reinstatements,
    'agg_deductible': p_agg_deductible,
    'expense_ratio': p_expense_ratio,
}

print("XoL Contract terms defined:")
print(contract_terms)
`,

  CalculateCededLoss: `
import pandas as pd

def calculate_ceded_loss(df: pd.DataFrame, deductible: float, limit: float, loss_col: str):
    """
    Calculates the ceded loss for each claim based on the contract's deductible and limit.
    """
    print(f"Calculating ceded loss for layer {limit:,.0f} xs {deductible:,.0f}...")
    
    # Ceded loss is the portion of the loss above the deductible, up to the limit.
    df['ceded_loss'] = df[loss_col].apply(
        lambda loss: min(limit, max(0, loss - deductible))
    )
    
    print("'ceded_loss' column added to the dataframe.")
    return df

# Assuming 'large_claims_df' and 'contract_terms' are passed from previous steps
# Parameters from UI
p_loss_column = {loss_column}
# contract_deductible = contract_terms['deductible']
# contract_limit = contract_terms['limit']

# Execution
# ceded_df = calculate_ceded_loss(large_claims_df, contract_deductible, contract_limit, p_loss_column)
`,

  PriceXolContract: `
import pandas as pd
import numpy as np

def price_xol_contract(df: pd.DataFrame, contract: dict, volatility_loading: float,
                       year_column: str, ceded_loss_column: str):
    """
    경험 기반 방법으로 XoL 계약의 가격을 책정합니다.
    """
    print("경험 기반 XoL 계약 가격 책정 중...")
    
    yearly_ceded_losses = df.groupby(year_column)[ceded_loss_column].sum()
    print("\\n연도별 인출 손실:")
    print(yearly_ceded_losses)
    
    expected_loss = yearly_ceded_losses.mean()
    loss_volatility = yearly_ceded_losses.std()
    
    volatility_margin = loss_volatility * (volatility_loading / 100)
    pure_premium = expected_loss + volatility_margin
    
    expense_ratio = contract.get('expense_ratio', 0.3)
    gross_premium = pure_premium / (1 - expense_ratio)
    
    print(f"\\n--- 가격 책정 요약 ---")
    print(f"평균 연도별 인출 손실 (예상 손실): {expected_loss:,.2f}")
    print(f"연도별 손실 표준편차 (변동성): {loss_volatility:,.2f}")
    print(f"변동성 마진 ({volatility_loading}%): {volatility_margin:,.2f}")
    print(f"순 보험료 (손실 + 변동성): {pure_premium:,.2f}")
    print(f"총 보험료 ({expense_ratio*100:.1f}% 비용 로딩): {gross_premium:,.2f}")
    
    return gross_premium

# Assuming 'ceded_df' and 'contract_terms' are passed from previous steps
# Parameters from UI
p_volatility_loading = {volatility_loading}
p_year_column = {year_column}
p_ceded_loss_column = {ceded_loss_column}

# Execution
# final_price = price_xol_contract(
#     ceded_df, 
#     contract_terms, 
#     p_volatility_loading, 
#     p_year_column, 
#     p_ceded_loss_column
# )
`,
  DiversionChecker: `
import pandas as pd
import numpy as np
import statsmodels.api as sm
from scipy import stats

def fit_count_model(df, distribution_type, feature_columns, label_column, max_iter=100):
    X = df[feature_columns]
    y = df[label_column]
    mask = ~(X.isnull().any(axis=1) | y.isnull())
    X = sm.add_constant(X[mask], prepend=True)
    y = y[mask]
    if distribution_type == 'Poisson':
        return sm.Poisson(y, X).fit(maxiter=max_iter, disp=0), y
    model = sm.NegativeBinomial(y, X, loglike_method='nb2')
    results = model.fit(maxiter=max_iter, disp=0)
    # bfgs가 수렴하지 못하면(특징 척도 차이가 큰 경우 등) newton으로 다시 적합
    if not results.mle_retvals.get('converged', True) or not np.isfinite(results.llf):
        try:
            alt = model.fit(method='newton', maxiter=max_iter, disp=0)
            if alt.mle_retvals.get('converged', False) and np.isfinite(alt.llf):
                results = alt
        except Exception:
            pass
    return results, y

def dispersion_checker(df, feature_columns, label_column, max_iter=100):
    print("=== 과대산포 검사 (Diversion Checker) ===")
    feature_columns = [c for c in df.columns if c in feature_columns]  # 앱과 같은 열 순서
    # 1. 포아송 모델 적합
    poisson_results, y = fit_count_model(df, 'Poisson', feature_columns, label_column, max_iter)
    # 2. Dispersion φ = Σ(피어슨 잔차²) / (n - 특성 수 - 1), 평균 μ는 predict()로 구한다
    mu = np.asarray(poisson_results.predict(), dtype=float)
    yv = np.asarray(y, dtype=float)
    phi = np.sum(((yv - mu) / np.sqrt(mu))**2) / (len(yv) - len(feature_columns) - 1)
    print(f"Dispersion φ = {phi:.6f}")
    # 3. φ 기준 모델 추천 (φ < 1.2 Poisson, 1.2 ≤ φ < 2 Quasi-Poisson, φ ≥ 2 Negative Binomial)
    recommendation = "Poisson" if phi < 1.2 else ("QuasiPoisson" if phi < 2 else "NegativeBinomial")
    print(f"추천 모델: {recommendation}")
    # 4. 포아송 vs 음이항 AIC 비교 (보조 기준)
    nb_results, _ = fit_count_model(df, 'NegativeBinomial', feature_columns, label_column, max_iter)
    poisson_aic = float(poisson_results.aic)
    nb_aic = float(nb_results.aic) if np.isfinite(nb_results.aic) else None
    print(f"Poisson AIC: {poisson_aic:.6f}")
    print(f"Negative Binomial AIC: {nb_aic:.6f}" if nb_aic is not None else "Negative Binomial AIC: N/A")
    if nb_aic is not None:
        better = "Negative Binomial" if nb_aic < poisson_aic else "Poisson"
        print(f"AIC 비교: {better}이 더 낮은 AIC를 가짐 (더 나은 적합도)")
    # 5. Cameron–Trivedi 검정(NB2): ((y-μ)² - y)/μ = α·μ + ε (상수항 없음), H0: α = 0 vs H1: α > 0
    aux = ((yv - mu)**2 - yv) / mu
    ct = sm.OLS(aux, mu).fit()
    ct_alpha = float(ct.params[0])
    ct_stat = float(ct.tvalues[0])
    ct_pvalue = float(stats.norm.sf(ct_stat))
    print(f"Cameron–Trivedi α = {ct_alpha:.6f}, 검정 통계량 = {ct_stat:.6f}, 단측 p-value = {ct_pvalue:.6f}")
    if ct_pvalue < 0.05:
        print("결론: 과대산포가 통계적으로 유의함 (α > 0, 단측 p < 0.05)")
    else:
        print("결론: 과대산포가 통계적으로 유의하지 않음 (단측 p ≥ 0.05)")
    return {'phi': float(phi), 'recommendation': recommendation, 'poisson_aic': poisson_aic,
            'negative_binomial_aic': nb_aic, 'cameron_trivedi_coef': ct_alpha,
            'cameron_trivedi_pvalue': ct_pvalue}

# Parameters from UI
p_feature_columns = {feature_columns}
p_label_column = {label_column}
p_max_iter = {max_iter}

# Execution ('dataframe'은 앞 모듈의 출력이며 그대로 다음 모듈로 넘어간다)
dispersion_result = dispersion_checker(dataframe, p_feature_columns, p_label_column, p_max_iter)
`,
  KNN: `
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor

def create_knn_model(model_purpose: str = 'classification', n_neighbors: int = 3,
                     weights: str = 'uniform', algorithm: str = 'auto', metric: str = 'minkowski'):
    """
    Creates a K-Nearest Neighbors model using scikit-learn.
    This model uses k nearest neighbors to make predictions.
    It can handle both classification and regression tasks.
    """
    print(f"Creating K-Nearest Neighbors model ({model_purpose})...")
    
    if model_purpose == 'classification':
        model = KNeighborsClassifier(
            n_neighbors=n_neighbors,
            weights=weights,
            algorithm=algorithm,
            metric=metric
        )
    else:
        model = KNeighborsRegressor(
            n_neighbors=n_neighbors,
            weights=weights,
            algorithm=algorithm,
            metric=metric
        )
    
    print("Model created successfully.")
    return model

# Parameters from UI
p_model_purpose = {model_purpose}
p_n_neighbors = {n_neighbors}
p_weights = {weights}
p_algorithm = {algorithm}
p_metric = {metric}

# Execution
# knn_model = create_knn_model(p_model_purpose, p_n_neighbors, p_weights, p_algorithm, p_metric)

# This module defines the intent to use a scikit-learn KNeighborsClassifier/KNeighborsRegressor model.
# The actual training happens when this model is connected to a 'Train Model' module.
print(f"sklearn.neighbors.KNeighbors{'Classifier' if p_model_purpose == 'classification' else 'Regressor'} model configured.")
`,

  OutlierDetector: `
import pandas as pd
import numpy as np

# 이상치 탐지(IQR 1.5배 규칙, 결정적). 선택 열(없으면 전체 수치형)별 이상치 수·경계를 출력한다.
p_columns = {columns}
_cols = [c for c in (p_columns or []) if c in dataframe.columns]
if not _cols:
    _cols = dataframe.select_dtypes(include='number').columns.tolist()

print("Outlier detection (IQR, 1.5*IQR rule):")
for _c in _cols:
    _s = pd.to_numeric(dataframe[_c], errors='coerce')
    _q1 = _s.quantile(0.25); _q3 = _s.quantile(0.75)
    _iqr = _q3 - _q1
    _lo = _q1 - 1.5 * _iqr; _hi = _q3 + 1.5 * _iqr
    _n = int(((_s < _lo) | (_s > _hi)).sum())
    print(f"  {_c}: {_n} outliers / {int(_s.notna().sum())} values, bounds [{_lo:.6f}, {_hi:.6f}]")

# 분석 모듈: 'dataframe'는 변경 없이 다음 단계로 통과한다.
`,

  NormalityChecker: `
import pandas as pd
import numpy as np
from scipy import stats
from scipy.stats import jarque_bera, shapiro, kstest, anderson, normaltest
import matplotlib.pyplot as plt
import seaborn as sns
import io
import base64

def check_normality(data: pd.Series, tests: list):
    """
    데이터의 정규성을 다양한 검정 방법으로 확인합니다.
    """
    results = {
        'skewness': stats.skew(data.dropna()),
        'kurtosis': stats.kurtosis(data.dropna()),
        'jarque_bera': {},
        'test_results': []
    }
    
    # Jarque-Bera test
    jb_stat, jb_pvalue = jarque_bera(data.dropna())
    results['jarque_bera'] = {
        'statistic': jb_stat,
        'pvalue': jb_pvalue,
        'conclusion': 'Reject H0' if jb_pvalue < 0.05 else 'Fail to reject H0'
    }
    
    # Selected tests
    for test_type in tests:
        if test_type == 'shapiro_wilk':
            if len(data.dropna()) <= 5000:
                stat, pvalue = shapiro(data.dropna())
                results['test_results'].append({
                    'testType': 'shapiro_wilk',
                    'testName': 'Shapiro-Wilk Test',
                    'statistic': stat,
                    'pValue': pvalue,
                    'conclusion': 'Reject H0' if pvalue < 0.05 else 'Fail to reject H0',
                    'interpretation': 'Data is not normally distributed' if pvalue < 0.05 else 'Data appears to be normally distributed'
                })
        elif test_type == 'kolmogorov_smirnov':
            mean_val = data.dropna().mean()
            std_val = data.dropna().std()
            stat, pvalue = kstest(data.dropna(), lambda x: stats.norm.cdf(x, mean_val, std_val))
            results['test_results'].append({
                'testType': 'kolmogorov_smirnov',
                'testName': 'Kolmogorov-Smirnov Test',
                'statistic': stat,
                'pValue': pvalue,
                'conclusion': 'Reject H0' if pvalue < 0.05 else 'Fail to reject H0',
                'interpretation': 'Data does not follow normal distribution' if pvalue < 0.05 else 'Data follows normal distribution'
            })
        elif test_type == 'anderson_darling':
            result = anderson(data.dropna(), dist='norm')
            # Anderson-Darling returns critical values at different significance levels
            # We'll use the statistic and compare with critical value at 5% level
            stat = result.statistic
            critical_value = result.critical_values[2]  # 5% significance level
            pvalue = None  # Anderson-Darling doesn't provide p-value directly
            conclusion = 'Reject H0' if stat > critical_value else 'Fail to reject H0'
            results['test_results'].append({
                'testType': 'anderson_darling',
                'testName': 'Anderson-Darling Test',
                'statistic': stat,
                'criticalValue': critical_value,
                'pValue': pvalue,
                'conclusion': conclusion,
                'interpretation': 'Data is not normally distributed' if stat > critical_value else 'Data appears to be normally distributed'
            })
        elif test_type == 'dagostino_k2':
            stat, pvalue = normaltest(data.dropna())
            results['test_results'].append({
                'testType': 'dagostino_k2',
                'testName': "D'Agostino's K2 Test",
                'statistic': stat,
                'pValue': pvalue,
                'conclusion': 'Reject H0' if pvalue < 0.05 else 'Fail to reject H0',
                'interpretation': 'Data is not normally distributed' if pvalue < 0.05 else 'Data appears to be normally distributed'
            })
    
    return results

def plot_histogram_with_normal(data: pd.Series):
    """히스토그램과 정규분포 곡선을 함께 그립니다."""
    fig, ax = plt.subplots(figsize=(10, 6))
    data_clean = data.dropna()
    
    # Histogram
    ax.hist(data_clean, bins=30, density=True, alpha=0.7, color='skyblue', edgecolor='black')
    
    # Normal curve overlay
    mu, sigma = data_clean.mean(), data_clean.std()
    x = np.linspace(data_clean.min(), data_clean.max(), 100)
    y = stats.norm.pdf(x, mu, sigma)
    ax.plot(x, y, 'r-', linewidth=2, label=f'Normal (μ={mu:.2f}, σ={sigma:.2f})')
    
    ax.set_xlabel('Value')
    ax.set_ylabel('Density')
    ax.set_title('Histogram with Normal Curve Overlay')
    ax.legend()
    ax.grid(True, alpha=0.3)
    
    plt.tight_layout()
    
    # Convert to base64
    buf = io.BytesIO()
    plt.savefig(buf, format='png', dpi=100, bbox_inches='tight')
    buf.seek(0)
    img_base64 = base64.b64encode(buf.read()).decode('utf-8')
    plt.close()
    
    return img_base64

def plot_qq_plot(data: pd.Series):
    """Q-Q plot을 그립니다."""
    fig, ax = plt.subplots(figsize=(8, 8))
    data_clean = data.dropna()
    
    stats.probplot(data_clean, dist="norm", plot=ax)
    ax.set_title('Q-Q Plot')
    ax.grid(True, alpha=0.3)
    
    plt.tight_layout()
    
    buf = io.BytesIO()
    plt.savefig(buf, format='png', dpi=100, bbox_inches='tight')
    buf.seek(0)
    img_base64 = base64.b64encode(buf.read()).decode('utf-8')
    plt.close()
    
    return img_base64

def plot_ecdf_vs_normal(data: pd.Series):
    """ECDF와 정규분포 CDF를 비교합니다."""
    fig, ax = plt.subplots(figsize=(10, 6))
    data_clean = data.dropna()
    
    # ECDF
    sorted_data = np.sort(data_clean)
    y_ecdf = np.arange(1, len(sorted_data) + 1) / len(sorted_data)
    ax.plot(sorted_data, y_ecdf, 'b-', linewidth=2, label='ECDF')
    
    # Normal CDF
    mu, sigma = data_clean.mean(), data_clean.std()
    x = np.linspace(data_clean.min(), data_clean.max(), 100)
    y_cdf = stats.norm.cdf(x, mu, sigma)
    ax.plot(x, y_cdf, 'r--', linewidth=2, label=f'Normal CDF (μ={mu:.2f}, σ={sigma:.2f})')
    
    ax.set_xlabel('Value')
    ax.set_ylabel('Cumulative Probability')
    ax.set_title('ECDF vs Normal CDF')
    ax.legend()
    ax.grid(True, alpha=0.3)
    
    plt.tight_layout()
    
    buf = io.BytesIO()
    plt.savefig(buf, format='png', dpi=100, bbox_inches='tight')
    buf.seek(0)
    img_base64 = base64.b64encode(buf.read()).decode('utf-8')
    plt.close()
    
    return img_base64

def plot_boxplot(data: pd.Series):
    """Boxplot을 그립니다."""
    fig, ax = plt.subplots(figsize=(8, 6))
    data_clean = data.dropna()
    
    ax.boxplot(data_clean, vert=True)
    ax.set_ylabel('Value')
    ax.set_title('Boxplot')
    ax.grid(True, alpha=0.3, axis='y')
    
    plt.tight_layout()
    
    buf = io.BytesIO()
    plt.savefig(buf, format='png', dpi=100, bbox_inches='tight')
    buf.seek(0)
    img_base64 = base64.b64encode(buf.read()).decode('utf-8')
    plt.close()
    
    return img_base64

# Parameters from UI
column = {column}
tests = {tests}

# Execution
if column and column in dataframe.columns:
    data_series = dataframe[column]
    results = check_normality(data_series, tests)
    
    # Generate plots
    histogram_img = plot_histogram_with_normal(data_series)
    qq_plot_img = plot_qq_plot(data_series)
    ecdf_img = plot_ecdf_vs_normal(data_series)
    boxplot_img = plot_boxplot(data_series)
    
    # Output structure
    output = {
        'type': 'NormalityCheckerOutput',
        'column': column,
        'skewness': results['skewness'],
        'kurtosis': results['kurtosis'],
        'jarqueBera': results['jarque_bera'],
        'testResults': results['test_results'],
        'histogramImage': histogram_img,
        'qqPlotImage': qq_plot_img,
        'ecdfImage': ecdf_img,
        'boxplotImage': boxplot_img
    }
else:
    raise ValueError(f"Column '{column}' not found in dataframe")
`,

  HypothesisTesting: `
import pandas as pd
import numpy as np
from scipy.stats import chi2_contingency, f_oneway, levene, shapiro, kstest, ttest_1samp, ttest_ind, ttest_rel

# 가설검정(결정적). tests = [{testType, columns, options?}, ...] — 인앱 performHypothesisTests와 동일 로직.
tests_config = {tests}
print(f"Hypothesis testing ({len(tests_config)} test(s)):")
for test_config in tests_config:
    test_type = str(test_config['testType'])
    columns = test_config['columns']
    options = test_config.get('options', {})
    try:
        if test_type == 't_test_one_sample':
            sample = dataframe[columns[0]].dropna()
            statistic, p_value = ttest_1samp(sample, options.get('popmean', 0), alternative=options.get('alternative', 'two-sided'))
            name = 'One-Sample t-test'
        elif test_type == 't_test_independent':
            gc = options.get('group_column')
            if gc:
                gs = dataframe[gc].unique()
                g1 = dataframe[dataframe[gc] == gs[0]][columns[0]].dropna(); g2 = dataframe[dataframe[gc] == gs[1]][columns[0]].dropna()
            else:
                g1 = dataframe[columns[0]].dropna(); g2 = dataframe[columns[1]].dropna()
            statistic, p_value = ttest_ind(g1, g2, equal_var=options.get('equal_var', True), alternative=options.get('alternative', 'two-sided'))
            name = 'Independent t-test'
        elif test_type == 't_test_paired':
            paired = dataframe[[columns[0], columns[1]]].dropna()
            statistic, p_value = ttest_rel(paired[columns[0]], paired[columns[1]], alternative=options.get('alternative', 'two-sided'))
            name = 'Paired t-test'
        elif test_type == 'chi_square':
            ct = pd.crosstab(dataframe[columns[0]], dataframe[columns[1]])
            statistic, p_value, _dof, _exp = chi2_contingency(ct); name = 'Chi-square'
        elif test_type == 'anova':
            gc = columns[1] if len(columns) > 1 else None
            if gc:
                gs = dataframe[gc].unique(); gd = [dataframe[dataframe[gc] == g][columns[0]].dropna() for g in gs]
            else:
                gd = [dataframe[c].dropna() for c in columns]
            statistic, p_value = f_oneway(*gd); name = 'One-way ANOVA'
        elif test_type == 'ks_test':
            s = dataframe[columns[0]].dropna(); dist = options.get('distribution', 'norm')
            if dist == 'norm':
                statistic, p_value = kstest(s, 'norm', args=(s.mean(), s.std()))
            elif dist == 'uniform':
                statistic, p_value = kstest(s, 'uniform')
            else:
                statistic, p_value = kstest(s, dataframe[columns[1]].dropna())
            name = 'Kolmogorov-Smirnov'
        elif test_type == 'shapiro_wilk':
            s = dataframe[columns[0]].dropna()
            if len(s) > 5000:
                s = s.sample(5000, random_state=42)
            statistic, p_value = shapiro(s); name = 'Shapiro-Wilk'
        elif test_type == 'levene':
            gc = columns[1] if len(columns) > 1 else None
            if gc:
                gs = dataframe[gc].unique(); gd = [dataframe[dataframe[gc] == g][columns[0]].dropna() for g in gs]
            else:
                gd = [dataframe[c].dropna() for c in columns]
            statistic, p_value = levene(*gd, center=options.get('center', 'median')); name = 'Levene'
        else:
            print(f"  [{test_type}] unsupported test type"); continue
        concl = 'Reject H0' if float(p_value) < 0.05 else 'Fail to reject H0'
        print(f"  {name} {list(columns)}: statistic={float(statistic):.6f}, p-value={float(p_value):.6f} -> {concl}")
    except Exception as _e:
        print(f"  [{test_type}] error: {_e}")

# 분석 모듈: 'dataframe'는 변경 없이 다음 단계로 통과한다.
`,

  Correlation: `
import pandas as pd

# 변수 간 상관분석(결정적). 선택 열(없으면 전체 수치형)의 Pearson 상관행렬을 계산·출력한다.
p_columns = {columns}
_cols = [c for c in (p_columns or []) if c in dataframe.columns]
if not _cols:
    _cols = dataframe.select_dtypes(include='number').columns.tolist()

correlation_matrix = dataframe[_cols].corr(method='pearson')
print("Correlation matrix (Pearson):")
print(correlation_matrix.round(6).to_string())

# 분석 모듈: 'dataframe'는 변경 없이 다음 단계로 통과한다.
`,

  // ===== JMDC Analysis Modules (PRD v2.0 §17, J1~J7) =====
  JMDCCohortBuilder: `
# [J1] JMDC Cohort Builder (PRD v2.0 §17.2)
# Index Date 기준 코호트 정의 + 합성 데이터 생성기 통합
# 실제 분석은 Pyodide를 통해 Python으로 실행됩니다 (utils/pyodideRunner.ts의 performJMDCCohort).

import pandas as pd
import numpy as np
from dateutil.relativedelta import relativedelta

# Parameters from UI
p_data_source       = {data_source}        # 'synthetic' | 'supabase' | 'csv'
p_synthetic_n       = {synthetic_n}
p_synthetic_seed    = {synthetic_seed}
p_index_date_rule   = {index_date_rule}    # 'birthday_age' | 'enrollment_date' | 'fixed_date'
p_index_age         = {index_age}
p_index_fixed_date  = {index_fixed_date}
p_age_min           = {age_at_index_min}
p_age_max           = {age_at_index_max}
p_washout_years     = {washout_years}
p_exclusion_dx      = {exclusion_diseases}  # ICD-10 prefix list (예: ['C00-C97'])
p_disease_free_yrs  = {disease_free_years}

def compute_index_date(df, rule, age=None, fixed_date=None):
    if rule == 'birthday_age':
        return df['birth_date'] + pd.to_timedelta((age * 365.25).__int__(), unit='D')
    if rule == 'fixed_date':
        return pd.to_datetime([fixed_date] * len(df))
    return df['first_obs_date']  # enrollment_date

# Funnel: each filter step counts remaining N.
funnel = []
# 1) source → 2) washout → 3) age window → 4) exclusion → 5) disease_free_years
# The full implementation is in pyodideRunner.ts (performJMDCCohort).
print("J1 JMDC Cohort Builder configured.")
`,

  JMDCOutcomeLabeler: `
# [J2] JMDC Outcome Labeler (PRD v2.0 §17.2)
# 코호트별 outcome event 발생 시점·검열 시점 산출.
# 실행: utils/pyodideRunner.ts의 performJMDCOutcomeLabeler.

import pandas as pd

# Parameters from UI
p_outcome_diseases     = {outcome_diseases}     # dict[label] → ICD-10 prefix list
p_outcome_window_years = {outcome_window_years}
p_confirm_suspect      = {confirm_suspect_flag}
p_multi_outcome_mode   = {multi_outcome_mode}   # 'single' | 'long'

# dataframe : 코호트 (J1 출력) — member_id, index_date, age_at_index, sex_code, ...
# dataframe2: claims_disease — member_id, icd10_code, onset_date, suspect_flag
# 출력 컬럼 추가: outcome_type, first_event_date, time_to_event_days, event_flag, censor_reason
print("J2 JMDC Outcome Labeler configured.")
`,

  JMDCIncidenceRate: `
# [J3] JMDC Incidence Rate (PRD v2.0 §17.2)
# person-years 분모 기반 조발생률·연령표준화발생률.
# 실행: utils/pyodideRunner.ts의 performJMDCIncidenceRate.

import pandas as pd
import numpy as np
from scipy.stats import chi2

# Parameters from UI
p_stratify_by         = {stratify_by}           # none | sex | age_band | sex_age
p_standard_population = {standard_population}   # internal | WHO_2000 | japan_2015 | korea_2020
p_rate_unit           = {rate_unit}             # 1000_PY | 10000_PY | 100000_PY
p_time_grid_years     = {time_grid_years}

def poisson_ci_byar(events, person_years):
    """Byar's approximation for Poisson 95% CI."""
    o = np.maximum(events, 0.5)
    lo = (o * (1 - 1/(9*o) - 1.96/(3*np.sqrt(o)))**3) / person_years
    hi = ((o+1) * (1 - 1/(9*(o+1)) + 1.96/(3*np.sqrt(o+1)))**3) / person_years
    return lo, hi

print("J3 JMDC Incidence Rate configured.")
`,

  JMDCSurvivalCompare: `
# [J4] JMDC Survival Compare (KM, log-rank) (PRD v2.0 §17.2)
# 2개 이상 군의 KM 곡선 + log-rank / stratified log-rank.
# lifelines 필요 → 첫 실행 시 micropip.install("lifelines").
# 실행: utils/pyodideRunner.ts의 performJMDCSurvivalCompare.

# import micropip; await micropip.install("lifelines")  # Pyodide 환경에서 자동 처리
from lifelines import KaplanMeierFitter
from lifelines.statistics import multivariate_logrank_test

# Parameters from UI
p_group_col           = {group_col}
p_time_horizons_years = {time_horizons_years}
p_logrank_method      = {logrank_method}   # standard | stratified
p_stratify_cols       = {stratify_cols}

# dataframe: J2 출력 (event_flag, time_to_event_days, + group column)
print("J4 JMDC Survival Compare configured.")
`,

  JMDCCumulativeIncidence: `
# [J5] JMDC Cumulative Incidence (PRD v2.0 §17.2)
# 경쟁위험 고려 누적 발생 함수 (Aalen-Johansen) or 1-KM (단일 사건).
# 실행: utils/pyodideRunner.ts의 performJMDCCumulativeIncidence.

# from lifelines import AalenJohansenFitter
import pandas as pd
import numpy as np

# Parameters from UI
p_event_col            = {event_col}
p_competing_event_cols = {competing_event_cols}
p_group_col            = {group_col}
p_time_grid_years      = {time_grid_years}
p_bootstrap_n          = {bootstrap_n}

print("J5 JMDC Cumulative Incidence configured.")
`,

  JMDCRiskStratification: `
# [J6] JMDC Risk Stratification (Cox PH) (PRD v2.0 §17.2)
# 공변량 보정 위험비 (HR) 산출. PH 가정 검정 (Schoenfeld) 포함.
# 실행: utils/pyodideRunner.ts의 performJMDCRiskStratification.

from lifelines import CoxPHFitter

# Parameters from UI
p_exposure_col   = {exposure_col}
p_covariates     = {covariates}
p_stratify_col   = {stratify_col}
p_ph_test        = {proportional_hazards_test}
p_tie_method     = {tie_method}    # efron | breslow

# 출력: HR table + PH check + trained Cox model (다음 ScoreModel 모듈에서 재사용 가능)
print("J6 JMDC Risk Stratification configured.")
`,

  JMDCKRJPMatcher: `
# [J7] JMDC KR-JP Matcher (PRD v2.0 §18, 4-Layer)
# L1 schema alignment / L2 vocab mapping / L3 standardisation / L4 PSM.
# 실행: utils/pyodideRunner.ts의 performJMDCMatcher.

from sklearn.linear_model import LogisticRegression
import numpy as np
import pandas as pd

# Parameters from UI
p_apply_schema    = {apply_schema_alignment}
p_apply_vocab     = {apply_vocab_mapping}
p_standardize     = {apply_standardization}    # none | direct | indirect_sir
p_standard_pop    = {standard_population}
p_apply_psm       = {apply_psm}
p_psm_covariates  = {psm_covariates}
p_caliper         = {caliper}
p_comparison_out  = {comparison_outcome}

# dataframe : JP cohort (J1+J2) / dataframe2: KR cohort (동일 스키마)
# 출력: SMD before/after, 표준화 발생률 비교, SIR (Byar), KM overlay.
print("J7 JMDC KR-JP Matcher configured.")
`,
};

export const getModuleCode = (
  module: CanvasModule | null,
  allModules?: CanvasModule[],
  connections?: Connection[]
): string => {
  if (!module) {
    return "# Select a module to view its Python code.";
  }

  // EvaluateStat의 경우 generateEvaluateStatCode 사용
  if (module.type === "EvaluateStat") {
    return generateEvaluateStatCode(module);
  }

  // PythonScript: 사용자 코드를 RAW로 삽입(replacePlaceholders는 문자열을 따옴표로 감싸 코드가 깨지므로 직접 처리).
  // 고급기능(AdvancedOnly)으로 게이트됨. 'dataframe'를 읽어 'scripted_data'를 만든다(없으면 통과).
  if (module.type === "PythonScript") {
    const userCode =
      (module.parameters?.code as string) || "scripted_data = dataframe";
    return [
      "import pandas as pd",
      "import numpy as np",
      "",
      "# === 사용자 정의 Python 코드(고급기능) — 'dataframe' 입력, 'scripted_data' 출력 ===",
      "# 주의: 임의 코드 실행. 재현성을 위해 무작위 사용 시 시드를 고정하세요(random_state=42 등).",
      userCode,
      "if 'scripted_data' not in dir():",
      "    scripted_data = dataframe  # 사용자가 scripted_data를 만들지 않으면 입력을 그대로 통과",
    ].join("\n");
  }

  // ModelAnalysisReport: 데이터 분석이 아닌 문서화(메타) 모듈.
  // Python export·verify 대상이 아니므로 실행 코드를 내보내지 않고 안내 주석만 남긴다
  // (전체 코드 파이프라인에 들어가도 부작용이 없도록 no-op).
  if (module.type === "ModelAnalysisReport") {
    return [
      "# === 모델 분석보고서(ModelAnalysisReport) — 문서화(메타) 모듈 ===",
      "# 이 모듈은 데이터 분석이 아니라, 파이프라인 메타데이터로 HTML 보고서를 만드는 문서화 모듈입니다.",
      "# 따라서 Python 코드 내보내기/재현성 검증(verify) 대상이 아닙니다(분석 로직 없음).",
      "# 보고서가 인용하는 수치는 위쪽(업스트림) 분석 모듈의 결정적 결과에서 가져옵니다.",
      "pass",
    ].join("\n");
  }

  // ResultModel의 경우 연결된 모델 타입에 따라 코드 생성
  if (module.type === "ResultModel" && allModules && connections) {
    const modelInputConnection = connections.find(
      (c) => c.to.moduleId === module.id && c.to.portName === "model_in"
    );

    if (modelInputConnection) {
      const modelSourceModule = allModules.find(
        (m) => m.id === modelInputConnection.from.moduleId
      );

      if (modelSourceModule) {
        // 모델 타입 확인
        let modelType: string | null = null;

        if (modelSourceModule.type === "OLSModel") {
          modelType = "OLS";
        } else if (modelSourceModule.type === "LogisticModel") {
          modelType = "Logit";
        } else if (modelSourceModule.type === "PoissonModel") {
          modelType = "Poisson";
        } else if (modelSourceModule.type === "QuasiPoissonModel") {
          modelType = "QuasiPoisson";
        } else if (modelSourceModule.type === "NegativeBinomialModel") {
          modelType = "NegativeBinomial";
        } else if (modelSourceModule.type === "StatModels") {
          modelType = modelSourceModule.parameters.model || "Gamma";
        } else if (
          modelSourceModule.outputData?.type === "ModelDefinitionOutput"
        ) {
          modelType = modelSourceModule.outputData.modelType;
        }

        if (modelType) {
          return generateResultModelCode(
            module,
            modelType,
            modelSourceModule.parameters
          );
        }
      }
    }
  }

  // SplitData 모듈의 경우 특별한 처리
  if (module.type === "SplitData") {
    const { train_size, random_state, shuffle, stratify, stratify_column } =
      module.parameters;

    // Python 코드 스니펫은 replacePlaceholders를 거치지 않고 직접 치환
    // (replacePlaceholders는 문자열을 따옴표로 감싸기 때문에 코드가 깨짐)
    const codeSnippets: Record<string, string> = {
      split_train_size:
        train_size !== undefined && train_size !== null && train_size !== ""
          ? `p_train_size = ${train_size}`
          : "# train_size: using default (None)",
      split_random_state:
        random_state !== undefined &&
        random_state !== null &&
        random_state !== ""
          ? `p_random_state = ${random_state}`
          : "p_random_state = 42  # 재현성 보장을 위한 기본 시드 (모듈 기본값과 동일)",
      split_shuffle:
        shuffle !== undefined && shuffle !== null && shuffle !== ""
          ? `p_shuffle = ${
              shuffle === "True" || shuffle === true ? "True" : "False"
            }`
          : "# shuffle: using default (True)",
      split_stratify:
        stratify !== undefined && stratify !== null && stratify !== ""
          ? `p_stratify = ${
              stratify === "True" || stratify === true ? "True" : "False"
            }`
          : "# stratify: using default (None)",
      split_stratify_check:
        stratify !== undefined &&
        stratify !== null &&
        stratify !== "" &&
        (stratify === "True" || stratify === true)
          ? `if p_stratify and p_stratify_column and p_stratify_column != "None":\n    stratify_array = df[p_stratify_column]`
          : `if p_stratify_column and p_stratify_column != "None":\n    stratify_array = df[p_stratify_column]`,
      split_train_size_kwarg:
        train_size !== undefined && train_size !== null && train_size !== ""
          ? "split_kwargs['train_size'] = p_train_size"
          : "",
      split_random_state_kwarg:
        // 재현성: random_state는 항상 전달한다(미설정 시 기본 시드 42).
        "split_kwargs['random_state'] = p_random_state",
      split_shuffle_kwarg:
        shuffle !== undefined && shuffle !== null && shuffle !== ""
          ? "split_kwargs['shuffle'] = p_shuffle"
          : "",
    };

    const template =
      templates[module.type] || `# Code for ${module.name} is not available.`;

    // 1단계: 코드 스니펫 플레이스홀더를 직접 치환 (따옴표 감싸기 없음)
    let code = template.trim();
    for (const key of Object.keys(codeSnippets)) {
      code = code.replace(new RegExp(`\\{${key}\\}`, "g"), codeSnippets[key]);
    }
    // 2단계: 실제 파라미터 값을 Python 값으로 치환 (문자열은 따옴표로 감쌈)
    return replacePlaceholders(code, module.parameters);
  }

  // LoadData: URL 소스 전용 가산 분기 (Phase 4)
  // sourceType === "url"일 때만 동작. 파일/로컬 소스는 아래 일반 경로로
  // 떨어져 기존과 byte-identical한 코드를 생성한다(기존 분기 미수정).
  if (module.type === "LoadData" && module.parameters?.sourceType === "url") {
    const rawUrl = String(module.parameters.source ?? "");
    const safeUrl = rawUrl.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    return [
      "import pandas as pd",
      "",
      "# CSV를 URL(원격)에서 직접 불러와 DataFrame으로 반환합니다.",
      "# Parameters from UI (URL source)",
      `file_path = '${safeUrl}'`,
      "",
      "# Execution",
      "dataframe = pd.read_csv(file_path)",
    ].join("\n");
  }

  const template =
    templates[module.type] || `# Code for ${module.name} is not available.`;
  return replacePlaceholders(
    template.trim(),
    withPrunedColumnSelections(module, allModules, connections)
  );
};

/**
 * ResultModel의 모델 타입에 맞는 코드를 생성합니다
 */
function generateResultModelCode(
  module: CanvasModule,
  modelType: string,
  modelParams: Record<string, any>
): string {
  const { feature_columns, label_column } = module.parameters;
  const max_iter = modelParams.max_iter || 100;
  const disp = modelParams.disp || 1.0;

  let code = `import pandas as pd
import numpy as np
import statsmodels.api as sm

# Parameters from UI (Result Model)
p_feature_columns = ${JSON.stringify(feature_columns || [])}
p_label_column = ${label_column ? `'${label_column}'` : "None"}

# Assuming 'dataframe' is passed from a data module and 'model_definition' is passed from the model definition module.
# Extract features and label
X = dataframe[p_feature_columns]
y = dataframe[p_label_column]
X = sm.add_constant(X, prepend=True)

# Create model instance based on the connected model definition module
`;

  // 모델 타입에 따라 코드 생성 (연결된 모델 정의 모듈의 타입에 따라)
  if (modelType === "OLS") {
    code += `# OLS 모델 인스턴스 생성 및 피팅
# (모델 정의는 OLS Model 모듈에서 제공됨)
model = sm.OLS(y, X)
results = model.fit()

print("\\n--- OLS 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "Logit" || modelType === "Logistic") {
    code += `# Logistic 모델 인스턴스 생성 및 피팅
# (모델 정의는 Logistic Model 모듈에서 제공됨)
model = sm.Logit(y, X)
results = model.fit()

print("\\n--- Logistic 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "Poisson") {
    code += `# Poisson 모델 인스턴스 생성 및 피팅
# (모델 정의는 Poisson Model 모듈에서 제공됨, max_iter=${max_iter})
model = sm.Poisson(y, X)
results = model.fit(maxiter=${max_iter})

print("\\n--- Poisson 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "QuasiPoisson") {
    code += `# Quasi-Poisson 모델 인스턴스 생성 및 피팅
# (모델 정의는 Quasi-Poisson Model 모듈에서 제공됨, max_iter=${max_iter})
model = sm.GLM(y, X, family=sm.families.Poisson())
results = model.fit(maxiter=${max_iter})

# Quasi-Poisson은 분산을 과분산 파라미터로 조정
mu = results.mu
pearson_resid = (y - mu) / np.sqrt(mu)
phi = np.sum(pearson_resid**2) / (len(y) - len(p_feature_columns) - 1)
results.scale = phi

print("\\n--- Quasi-Poisson 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "NegativeBinomial") {
    code += `# Negative Binomial 모델 인스턴스 생성 및 피팅
# (모델 정의는 Negative Binomial Model 모듈에서 제공됨, max_iter=${max_iter}, disp=${disp})
model = sm.NegativeBinomial(y, X, loglike_method='nb2')
results = model.fit(maxiter=${max_iter}, disp=${disp})
# bfgs가 수렴하지 못하면(특징 척도 차이가 큰 경우 등) newton으로 다시 적합
if not results.mle_retvals.get('converged', True) or not np.isfinite(results.llf):
    try:
        alt = model.fit(method='newton', maxiter=${max_iter}, disp=${disp})
        if alt.mle_retvals.get('converged', False) and np.isfinite(alt.llf):
            results = alt
    except Exception:
        pass

print("\\n--- Negative Binomial 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "Gamma") {
    code += `# Gamma 모델 인스턴스 생성 및 피팅
# (모델 정의는 Stat Models 모듈에서 제공됨, model type: Gamma)
model = sm.GLM(y, X, family=sm.families.Gamma())
results = model.fit()

print("\\n--- Gamma 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else if (modelType === "Tweedie") {
    code += `# Tweedie 모델 인스턴스 생성 및 피팅
# (모델 정의는 Stat Models 모듈에서 제공됨, model type: Tweedie)
model = sm.GLM(y, X, family=sm.families.Tweedie(var_power=1.5))
results = model.fit()

print("\\n--- Tweedie 모델 결과 ---")
print(results.summary())

model_results = results
`;
  } else {
    code += `# 알 수 없는 모델 타입: ${modelType}
print(f"오류: 알 수 없는 모델 타입 '${modelType}'")
model_results = None
`;
  }

  return code;
}

/**
 * EvaluateStat 모듈의 코드를 생성합니다
 */
function generateEvaluateStatCode(module: CanvasModule): string {
  const { label_column, prediction_column, model_type } = module.parameters;

  let code = `import pandas as pd
import numpy as np
import statsmodels.api as sm
from scipy import stats
from sklearn.metrics import mean_squared_error, mean_absolute_error, r2_score

# Parameters from UI
p_label_column = ${label_column ? `'${label_column}'` : "None"}
p_prediction_column = ${prediction_column ? `'${prediction_column}'` : "None"}
p_model_type = ${model_type ? `'${model_type}'` : "None"}

# Assuming 'dataframe' is passed from a data module.
# Extract actual and predicted values
y_true = dataframe[p_label_column].values
y_pred = dataframe[p_prediction_column].values

# 기본 통계량 계산 (전통적인 방법)
print("=" * 60)
print("통계 모델 평가 (Evaluate Stat)")
print("=" * 60)

# 기본 회귀 메트릭
mse = float(mean_squared_error(y_true, y_pred))
rmse = float(np.sqrt(mse))
mae = float(mean_absolute_error(y_true, y_pred))
r2 = float(r2_score(y_true, y_pred))

print(f"\\n--- 기본 통계량 ---")
print(f"Mean Squared Error (MSE): {mse:.6f}")
print(f"Root Mean Squared Error (RMSE): {rmse:.6f}")
print(f"Mean Absolute Error (MAE): {mae:.6f}")
print(f"R-squared: {r2:.6f}")

# 잔차 계산
residuals = (y_true - y_pred).tolist()
residuals_array = np.array(residuals)

print(f"\\n--- 잔차 통계량 ---")
print(f"Mean Residual: {np.mean(residuals_array):.6f}")
print(f"Std Residual: {np.std(residuals_array):.6f}")
print(f"Min Residual: {np.min(residuals_array):.6f}")
print(f"Max Residual: {np.max(residuals_array):.6f}")

# 모델 타입별 특수 통계량 (선택적)
`;

  if (model_type) {
    code += `
# 모델 타입: ${model_type}
if p_model_type and p_model_type != '' and p_model_type != 'None':
    print(f"\\n--- ${model_type} 모델 특수 통계량 ---")
    
    if p_model_type in ['Poisson', 'NegativeBinomial', 'QuasiPoisson']:
        # Count regression 모델 통계량
        mu = np.maximum(y_pred, 1e-10)  # 0 방지
        deviance_val = 2 * np.sum(y_true * np.log(np.maximum(y_true, 1e-10) / mu) - (y_true - mu))
        deviance = float(deviance_val)
        
        # Pearson chi2
        pearson_resid = (y_true - mu) / np.sqrt(mu)
        pearson_chi2_val = np.sum(pearson_resid ** 2)
        pearson_chi2 = float(pearson_chi2_val)
        
        # Dispersion (phi)
        n = len(y_true)
        p = 1  # 간단히 1로 가정 (실제로는 모델의 파라미터 수)
        dispersion_val = pearson_chi2_val / (n - p) if (n - p) > 0 else 1.0
        dispersion = float(dispersion_val)
        
        if p_model_type == 'Poisson':
            # Log-likelihood (Poisson)
            log_likelihood_val = np.sum(stats.poisson.logpmf(y_true, mu))
            log_likelihood = float(log_likelihood_val)
            
            # AIC, BIC (근사치)
            aic = float(-2 * log_likelihood_val + 2 * p)
            bic = float(-2 * log_likelihood_val + np.log(n) * p)
            
            print(f"Deviance: {deviance:.6f}")
            print(f"Pearson chi²: {pearson_chi2:.6f}")
            print(f"Dispersion (φ): {dispersion:.6f}")
            print(f"Log-Likelihood: {log_likelihood:.6f}")
            print(f"AIC: {aic:.6f}")
            print(f"BIC: {bic:.6f}")
        else:
            print(f"Deviance: {deviance:.6f}")
            print(f"Pearson chi²: {pearson_chi2:.6f}")
            print(f"Dispersion (φ): {dispersion:.6f}")
    
    elif p_model_type in ['Logistic', 'Logit']:
        # Logistic regression 통계량
        y_pred_clipped = np.clip(y_pred, 1e-10, 1 - 1e-10)
        y_true_clipped = np.clip(y_true, 1e-10, 1 - 1e-10)
        deviance_val = -2 * np.sum(y_true * np.log(y_pred_clipped) + (1 - y_true) * np.log(1 - y_pred_clipped))
        deviance = float(deviance_val)
        
        # Pearson chi2
        pearson_resid = (y_true - y_pred) / np.sqrt(y_pred * (1 - y_pred) + 1e-10)
        pearson_chi2_val = np.sum(pearson_resid ** 2)
        pearson_chi2 = float(pearson_chi2_val)
        
        # Log-likelihood
        log_likelihood_val = np.sum(y_true * np.log(y_pred_clipped) + (1 - y_true) * np.log(1 - y_pred_clipped))
        log_likelihood = float(log_likelihood_val)
        
        n = len(y_true)
        p = 1
        aic = float(-2 * log_likelihood_val + 2 * p)
        bic = float(-2 * log_likelihood_val + np.log(n) * p)
        
        print(f"Deviance: {deviance:.6f}")
        print(f"Pearson chi²: {pearson_chi2:.6f}")
        print(f"Log-Likelihood: {log_likelihood:.6f}")
        print(f"AIC: {aic:.6f}")
        print(f"BIC: {bic:.6f}")
    
    elif p_model_type == 'OLS':
        # OLS 통계량
        deviance_val = np.sum((y_true - y_pred) ** 2)
        deviance = float(deviance_val)
        
        # Log-likelihood (normal distribution)
        n = len(y_true)
        sigma2 = deviance_val / n if n > 0 else 1.0
        log_likelihood_val = -0.5 * n * (np.log(2 * np.pi * sigma2) + 1)
        log_likelihood = float(log_likelihood_val)
        
        p = 1
        aic = float(-2 * log_likelihood_val + 2 * p)
        bic = float(-2 * log_likelihood_val + np.log(n) * p)
        
        print(f"Deviance (Residual Sum of Squares): {deviance:.6f}")
        print(f"Log-Likelihood: {log_likelihood:.6f}")
        print(f"AIC: {aic:.6f}")
        print(f"BIC: {bic:.6f}")

print("\\n" + "=" * 60)
print("평가 완료")
print("=" * 60)
`;
  } else {
    code += `
print("\\n모델 타입이 지정되지 않아 기본 통계량만 계산되었습니다.")
print("모델 타입을 지정하면 추가 통계량(Deviance, AIC, BIC 등)을 계산할 수 있습니다.")

print("\\n" + "=" * 60)
print("평가 완료")
print("=" * 60)
`;
  }

  return code;
}

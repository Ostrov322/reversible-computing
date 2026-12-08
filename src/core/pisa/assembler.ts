import {
  Instruction,
  Diagnostic,
  Program,
  OpCode,
  RegisterIndex,
  BranchKind,
} from './types';

const REGISTER_MAP: Record<string, RegisterIndex> = {
  r0: 0, r1: 1, r2: 2, r3: 3, r4: 4, r5: 5, r6: 6, r7: 7,
};

const OPCODES: OpCode[] = [
  'NOP',
  'ADD', 'SUB', 'XOR',
  'ADDI', 'SUBI', 'XORI',
  'NEG',
  'ROTL', 'ROTR',
  'SWAP', 'EXCH',
  'BEQ', 'BNE', 'BLT', 'BGE', 'BRA',
  'FROMEQ', 'FROMNE', 'FROMLT', 'FROMGE', 'FROMBRA',
];

function parseRegister(token: string, line: number, diagnostics: Diagnostic[]): RegisterIndex | null {
  const lower = token.toLowerCase();
  if (lower in REGISTER_MAP) return REGISTER_MAP[lower];
  diagnostics.push({ line, message: `Invalid register: ${token}`, severity: 'error' });
  return null;
}

function parseImmediate(token: string, line: number, diagnostics: Diagnostic[]): number | null {
  try {
    let value: number;
    if (token.startsWith('0x') || token.startsWith('0X')) {
      value = parseInt(token.slice(2), 16);
    } else {
      value = parseInt(token, 10);
    }
    if (isNaN(value)) throw new Error();
    return value >>> 0;
  } catch {
    diagnostics.push({ line, message: `Invalid immediate: ${token}`, severity: 'error' });
    return null;
  }
}

function parseShiftAmount(token: string, line: number, diagnostics: Diagnostic[]): number | null {
  const imm = parseImmediate(token, line, diagnostics);
  if (imm === null) return null;
  return imm & 31;
}

function checkSelfRegister(op: OpCode, rd: RegisterIndex, rs: RegisterIndex, line: number, diagnostics: Diagnostic[]) {
  if (rd === rs) {
    const opName = op === 'EXCH' ? 'EXCH' : op;
    diagnostics.push({
      line,
      message: `Destructive self-register: ${opName} r${rd}, r${rs} (rd === rs)`,
      severity: 'error',
    });
  }
}

export function assemble(source: string): Program {
  const lines = source.split('\n');
  const diagnostics: Diagnostic[] = [];
  const instructions: Instruction[] = [];
  const labels: Record<string, number> = {};
  const labelLines: Record<string, number> = {};

  // First pass: collect labels and parse instructions
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let line = lines[i].trim();

    // Remove comments
    const commentIdx = line.indexOf('#');
    const semiIdx = line.indexOf(';');
    const slashIdx = line.indexOf('//');
    const firstComment = [commentIdx, semiIdx, slashIdx].filter(x => x >= 0).sort((a, b) => a - b)[0];
    if (firstComment !== undefined && firstComment >= 0) {
      line = line.slice(0, firstComment).trim();
    }

    if (!line) continue;

    // Check for label
    const labelMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*):\s*(.*)$/);
    let label: string | null = null;
    let rest = line;

    if (labelMatch) {
      label = labelMatch[1];
      rest = labelMatch[2].trim();
      if (label in labels) {
        diagnostics.push({ line: lineNum, message: `Duplicate label: ${label}`, severity: 'error' });
      } else {
        labels[label] = instructions.length;
        labelLines[label] = lineNum;
      }
    }

    if (!rest) continue;

    // Parse instruction
    const tokens = rest.split(/[\s,]+/).filter(t => t);
    if (tokens.length === 0) continue;

    const opToken = tokens[0].toUpperCase();
    if (!OPCODES.includes(opToken as OpCode)) {
      diagnostics.push({ line: lineNum, message: `Unknown opcode: ${opToken}`, severity: 'error' });
      continue;
    }

    const op = opToken as OpCode;
    const instr: Instruction = { op, line: lineNum, text: rest };

    try {
      switch (op) {
        case 'NOP':
          break;

        case 'ADD':
        case 'SUB':
        case 'XOR': {
          if (tokens.length !== 3) throw new Error('Expected: OP rd, rs');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          const rs = parseRegister(tokens[2], lineNum, diagnostics);
          if (rd !== null && rs !== null) {
            instr.rd = rd;
            instr.rs = rs;
            checkSelfRegister(op, rd, rs, lineNum, diagnostics);
          }
          break;
        }

        case 'ADDI':
        case 'SUBI':
        case 'XORI': {
          if (tokens.length !== 3) throw new Error('Expected: OP rd, imm');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          const imm = parseImmediate(tokens[2], lineNum, diagnostics);
          if (rd !== null && imm !== null) {
            instr.rd = rd;
            instr.imm = imm;
          }
          break;
        }

        case 'NEG': {
          if (tokens.length !== 2) throw new Error('Expected: NEG rd');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          if (rd !== null) instr.rd = rd;
          break;
        }

        case 'ROTL':
        case 'ROTR': {
          if (tokens.length !== 3) throw new Error('Expected: OP rd, shamt');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          const shamt = parseShiftAmount(tokens[2], lineNum, diagnostics);
          if (rd !== null && shamt !== null) {
            instr.rd = rd;
            instr.shamt = shamt;
          }
          break;
        }

        case 'SWAP': {
          if (tokens.length !== 3) throw new Error('Expected: SWAP rd, rs');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          const rs = parseRegister(tokens[2], lineNum, diagnostics);
          if (rd !== null && rs !== null) {
            instr.rd = rd;
            instr.rs = rs;
            checkSelfRegister(op, rd, rs, lineNum, diagnostics);
          }
          break;
        }

        case 'EXCH': {
          if (tokens.length !== 3) throw new Error('Expected: EXCH rd, [rs]');
          const rd = parseRegister(tokens[1], lineNum, diagnostics);
          let rsToken = tokens[2].replace(/[\[\]()]/g, '');
          const rs = parseRegister(rsToken, lineNum, diagnostics);
          if (rd !== null && rs !== null) {
            instr.rd = rd;
            instr.rs = rs;
            checkSelfRegister(op, rd, rs, lineNum, diagnostics);
          }
          break;
        }

        case 'BEQ':
        case 'BNE':
        case 'BLT':
        case 'BGE':
        case 'BRA': {
          instr.branchKind = op === 'BRA' ? 'BRA' : op.slice(1) as BranchKind;
          instr.isFrom = false;
          if (op === 'BRA') {
            if (tokens.length !== 2) throw new Error('Expected: BRA target');
            instr.targetLabel = tokens[1];
          } else {
            if (tokens.length !== 4) throw new Error('Expected: OP r1, r2, target');
            const r1 = parseRegister(tokens[1], lineNum, diagnostics);
            const r2 = parseRegister(tokens[2], lineNum, diagnostics);
            if (r1 !== null && r2 !== null) {
              instr.r1 = r1;
              instr.r2 = r2;
            }
            instr.targetLabel = tokens[3];
          }
          break;
        }

        case 'FROMEQ':
        case 'FROMNE':
        case 'FROMLT':
        case 'FROMGE':
        case 'FROMBRA': {
          instr.branchKind = op === 'FROMBRA' ? 'BRA' : op.slice(4) as BranchKind;
          instr.isFrom = true;
          if (op === 'FROMBRA') {
            if (tokens.length !== 2) throw new Error('Expected: FROMBRA source');
            instr.targetLabel = tokens[1];
          } else {
            if (tokens.length !== 4) throw new Error('Expected: OP r1, r2, source');
            const r1 = parseRegister(tokens[1], lineNum, diagnostics);
            const r2 = parseRegister(tokens[2], lineNum, diagnostics);
            if (r1 !== null && r2 !== null) {
              instr.r1 = r1;
              instr.r2 = r2;
            }
            instr.targetLabel = tokens[3];
          }
          break;
        }
      }
    } catch (e) {
      diagnostics.push({ line: lineNum, message: (e as Error).message, severity: 'error' });
    }

    instructions.push(instr);
  }

  // Second pass: resolve branch targets and validate paired branches
  const branchIndices: number[] = [];
  const fromIndices: number[] = [];

  for (let i = 0; i < instructions.length; i++) {
    const instr = instructions[i];
    if (instr.op.startsWith('B') && !instr.op.startsWith('FROM')) {
      branchIndices.push(i);
    } else if (instr.op.startsWith('FROM')) {
      fromIndices.push(i);
    }
  }

  // Validate B* instructions
  for (const srcIdx of branchIndices) {
    const bInstr = instructions[srcIdx];
    if (!bInstr.targetLabel) continue;

    const targetLabel = bInstr.targetLabel;
    if (!(targetLabel in labels)) {
      diagnostics.push({
        line: bInstr.line,
        message: `Undefined label: ${targetLabel}`,
        severity: 'error',
      });
      continue;
    }

    const dstIdx = labels[targetLabel];
    if (dstIdx < 0 || dstIdx >= instructions.length) {
      diagnostics.push({
        line: bInstr.line,
        message: `Invalid target index for label ${targetLabel}`,
        severity: 'error',
      });
      continue;
    }

    const fromInstr = instructions[dstIdx];
    if (!fromInstr.op.startsWith('FROM')) {
      diagnostics.push({
        line: bInstr.line,
        message: `B* target must be a FROM* instruction, got ${fromInstr.op}`,
        severity: 'error',
      });
      continue;
    }

    const delta = dstIdx - srcIdx;
    if (delta === 0) {
      diagnostics.push({
        line: bInstr.line,
        message: `Branch delta cannot be zero (B* and FROM* at same position)`,
        severity: 'error',
      });
      continue;
    }

    // Check that FROM* points back to this B*
    if (fromInstr.targetLabel) {
      const fromTargetLabel = fromInstr.targetLabel;
      if (!(fromTargetLabel in labels) || labels[fromTargetLabel] !== srcIdx) {
        diagnostics.push({
          line: fromInstr.line,
          message: `FROM* target label must point back to paired B* instruction`,
          severity: 'error',
        });
        continue;
      }
    } else {
      diagnostics.push({
        line: fromInstr.line,
        message: `FROM* instruction missing target label`,
        severity: 'error',
      });
      continue;
    }

    // Store delta on both instructions
    bInstr.delta = delta;
    fromInstr.delta = delta;

    // Forward skip validation (delta > 0)
    if (delta > 0) {
      // Check identical branchKind
      if (bInstr.branchKind !== fromInstr.branchKind) {
        diagnostics.push({
          line: bInstr.line,
          message: `Forward skip: B* and FROM* must have identical branchKind (${bInstr.branchKind} vs ${fromInstr.branchKind})`,
          severity: 'error',
        });
      }

      // Check identical registers for conditional branches
      if (bInstr.branchKind !== 'BRA') {
        if (bInstr.r1 !== fromInstr.r1 || bInstr.r2 !== fromInstr.r2) {
          diagnostics.push({
            line: bInstr.line,
            message: `Forward skip: B* and FROM* must have identical condition registers`,
            severity: 'error',
          });
        }

        // Check no instruction between modifies r1 or r2
        const regsToProtect = new Set([bInstr.r1, bInstr.r2].filter(r => r !== undefined) as RegisterIndex[]);
        for (let k = srcIdx + 1; k < dstIdx; k++) {
          const midInstr = instructions[k];
          const modifiedRegs = getModifiedRegisters(midInstr);
          for (const r of modifiedRegs) {
            if (regsToProtect.has(r)) {
              diagnostics.push({
                line: midInstr.line,
                message: `Forward skip: instruction modifies condition register r${r} between B* and FROM* (breaks reversibility)`,
                severity: 'error',
              });
            }
          }
        }
      }
    }
    // Backward loop (delta < 0): different conditions allowed, just need mutual reference
  }

  // Validate FROM* instructions (check for unmatched ones)
  for (const dstIdx of fromIndices) {
    const fromInstr = instructions[dstIdx];
    if (!fromInstr.targetLabel) {
      diagnostics.push({
        line: fromInstr.line,
        message: `FROM* instruction missing source label`,
        severity: 'error',
      });
      continue;
    }

    const srcLabel = fromInstr.targetLabel;
    if (!(srcLabel in labels)) {
      diagnostics.push({
        line: fromInstr.line,
        message: `Undefined label: ${srcLabel}`,
        severity: 'error',
      });
      continue;
    }

    const srcIdx = labels[srcLabel];
    if (srcIdx < 0 || srcIdx >= instructions.length) {
      diagnostics.push({
        line: fromInstr.line,
        message: `Invalid source index for label ${srcLabel}`,
        severity: 'error',
      });
      continue;
    }

    const bInstr = instructions[srcIdx];
    if (!bInstr.op.match(/^B(EQ|NE|LT|GE|RA)$/)) {
      diagnostics.push({
        line: fromInstr.line,
        message: `FROM* source must be a B* instruction, got ${bInstr.op}`,
        severity: 'error',
      });
      continue;
    }

    // Delta should already be set from B* validation
    if (fromInstr.delta === undefined) {
      fromInstr.delta = dstIdx - srcIdx;
    }
  }

  const hasErrors = diagnostics.some(d => d.severity === 'error');
  return {
    ok: !hasErrors,
    instructions,
    labels,
    sourceLines: lines,
    diagnostics,
  };
}

function getModifiedRegisters(instr: Instruction): RegisterIndex[] {
  const regs: RegisterIndex[] = [];
  switch (instr.op) {
    case 'ADD':
    case 'SUB':
    case 'XOR':
    case 'ADDI':
    case 'SUBI':
    case 'XORI':
    case 'NEG':
    case 'ROTL':
    case 'ROTR':
      if (instr.rd !== undefined) regs.push(instr.rd);
      break;
    case 'SWAP':
      if (instr.rd !== undefined) regs.push(instr.rd);
      if (instr.rs !== undefined) regs.push(instr.rs);
      break;
    case 'EXCH':
      if (instr.rd !== undefined) regs.push(instr.rd);
      break;
  }
  return regs;
}
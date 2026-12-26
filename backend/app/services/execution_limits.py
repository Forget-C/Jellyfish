"""跨载体的操作硬上限。各功能的局部限制单独声明。"""

OPERATION_LIMITS = {'requests': 144, 'tools': 32, 'seconds': 1800, 'corrections': 12,
                    'input': 8_388_608, 'output': 1_048_576}

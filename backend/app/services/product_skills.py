"""按业务声明读取随产品发布的方法。目录和方法标识由宿主提供。"""

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class BundledSkill:
    """目录只需元数据。实际读取时重验同一份文件中的版本。"""

    path: Path
    id: str
    name: str
    description: str
    version: str

    @classmethod
    def identify(cls, path, source):
        """读取当前文件头，避免在读取正文前扫描其他独立方法。"""
        if source.readline().strip() != '---':
            raise ValueError('缺少方法说明')
        metadata = {}
        for line in source:
            if line.strip() == '---':
                break
            key, value = line.strip().split(':', 1)
            metadata[key] = value.strip()
        else:
            raise ValueError('方法说明未结束')
        if path.parent.name != metadata.get('name') or not all(
                metadata.get(k) for k in ('title', 'description', 'version')):
            raise ValueError('方法标识或版本无效')
        return cls(path, metadata['name'], metadata['title'], metadata['description'], metadata['version'])

    @classmethod
    def inspect(cls, path):
        """只读取方法说明。"""
        with path.open(encoding='utf-8') as source:
            return cls.identify(path, source)

    def instructions(self, *, origin="direct") -> str:
        """重核目录信息与实际读取的方法版本。"""
        from app.tool_tracing import observe_skill

        with observe_skill(self, origin) as completed, self.path.open(encoding='utf-8') as source:
            if self.identify(self.path, source) != self:
                raise ValueError('方法版本已变化')
            body = source.read().strip()
            if body:
                completed()
            return body

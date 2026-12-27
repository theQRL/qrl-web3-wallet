type AddQrlChainUrlListProps = {
  title: string;
  urlList: string[];
};

const AddQrlChainUrlList = ({ title, urlList }: AddQrlChainUrlListProps) => {
  if (urlList.length)
    return (
      <div className="flex flex-col gap-1">
        <div>{title}</div>
        {urlList.map((url, index) => (
          <div key={url} className="break-all font-bold text-secondary">
            {index + 1}. {url}
          </div>
        ))}
      </div>
    );
};

export default AddQrlChainUrlList;
